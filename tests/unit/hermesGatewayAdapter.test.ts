// @vitest-environment node

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

// Temp HOME must be in place before importing the adapter: it captures HOME
// from the environment at module load (readRuntimeConfigFromEnv).
const tempHome = mkdtempSync(path.join(tmpdir(), "hermes3d-hermes-adapter-"));
const previousHome = process.env.HOME;
process.env.HOME = tempHome;

// --- Mock Hermes HTTP API ----------------------------------------------------
// The adapter talks to Hermes over http://HERMES_API_URL (/v1/models and
// /v1/chat/completions, SSE when stream:true). Stand up a local server and
// point the adapter at it before import so chat.send tests can capture the
// exact request bodies (system prompt + tools) the adapter sends.
type MockToolCall = { id: string; name: string; args: Record<string, unknown> };
type MockChatResponse = { text?: string; toolCalls?: MockToolCall[] };
type CapturedChatRequest = {
  model?: string;
  stream?: boolean;
  messages?: Array<{ role: string; content?: string }>;
  tools?: Array<{ function: { name: string } }>;
};
const chatResponseQueue: MockChatResponse[] = [];
const capturedChatRequests: CapturedChatRequest[] = [];

const hermesMock = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    let body: CapturedChatRequest & Record<string, unknown> = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
    if (req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "mock-model" }] }));
      return;
    }
    if (req.url === "/v1/chat/completions") {
      capturedChatRequests.push(body as CapturedChatRequest);
      const next: MockChatResponse = chatResponseQueue.shift() ?? { text: "ok" };
      if (body.stream) {
        const delta = next.toolCalls
          ? { tool_calls: next.toolCalls.map((tc, i) => ({ index: i, id: tc.id, type: "function", function: { name: tc.name, arguments: JSON.stringify(tc.args) } })) }
          : { content: next.text ?? "" };
        const payload = { choices: [{ delta, finish_reason: next.toolCalls ? "tool_calls" : "stop" }] };
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.end("data: " + JSON.stringify(payload) + "\n\ndata: [DONE]\n\n");
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        choices: [{
          message: {
            content: next.text ?? "",
            ...(next.toolCalls ? { tool_calls: next.toolCalls.map((tc) => ({ id: tc.id, type: "function", function: { name: tc.name, arguments: JSON.stringify(tc.args) } })) } : {}),
          },
          finish_reason: next.toolCalls ? "tool_calls" : "stop",
        }],
      }));
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "not found" } }));
  });
});
await new Promise<void>((resolve) => hermesMock.listen(0, "127.0.0.1", resolve));
const mockAddress = hermesMock.address();
if (!mockAddress || typeof mockAddress === "string") throw new Error("mock server address unavailable");
const previousApiUrl = process.env.HERMES_API_URL;
process.env.HERMES_API_URL = "http://127.0.0.1:" + String(mockAddress.port);

// Importing the adapter module must not start a server (require.main guard):
// if it did, this test process would bind the adapter port and hang.
const adapter = await import("../../server/hermes-gateway-adapter.js");
const {
  startAdapter,
  buildAgentSystemPrompt,
  executeToolCall,
  loadAgentsFromDisk,
  loadGatewayConfigFromDisk,
  flushPersistence,
  validateHermesWorkspace,
  resolveWorkspaceRelativePath,
  registerPersistenceFlushOnSignals,
} = adapter;

// The JS adapter's inferred return type is a resOk/resErr union; tests here
// only touch the field matching the asserted outcome, so type both as present.
type GatewayTestResponse = {
  type: string;
  id: string;
  ok: boolean;
  payload: Record<string, unknown>;
  error: { code: string; message: string };
};
const handleMethod = adapter.handleMethod as (
  method: string,
  params: Record<string, unknown>,
  id: string,
  sendEvent: (frame: never) => void
) => Promise<GatewayTestResponse>;

type JsonRecord = Record<string, unknown>;

function runAdapterChild(body: string): JsonRecord {
  const adapterPath = fileURLToPath(new URL("../../server/hermes-gateway-adapter.js", import.meta.url));
  const script = "const a=require(" + JSON.stringify(adapterPath) + ");(async()=>{" + body + "})().catch((e)=>{console.error(e);process.exit(1);});";
  const output = execFileSync(process.execPath, ["-e", script], {
    encoding: "utf8",
    timeout: 15_000,
    env: { ...process.env },
  });
  const marker = output.split("RESULT_JSON:").pop() ?? "";
  return JSON.parse(marker.trim()) as JsonRecord;
}

async function sendChatAndWait(params: Record<string, unknown>, events: JsonRecord[]): Promise<string> {
  const response = await handleMethod("chat.send", params, "chat-" + String(params.sessionKey ?? "main"), (frame: JsonRecord) => { events.push(frame); });
  expect(response).toMatchObject({ ok: true, payload: { status: "started" } });
  const runId = response.payload.runId as string;
  await handleMethod("agent.wait", { runId, timeoutMs: 8000 }, "wait-" + runId, () => {});
  return runId;
}

afterAll(async () => {
  // Let debounced history writes (500ms) land in tempHome before removing it.
  await new Promise((resolve) => setTimeout(resolve, 700));
  await new Promise<void>((resolve) => hermesMock.close(() => resolve()));
  if (previousHome === undefined) delete process.env.HOME; else process.env.HOME = previousHome;
  if (previousApiUrl === undefined) delete process.env.HERMES_API_URL; else process.env.HERMES_API_URL = previousApiUrl;
  rmSync(tempHome, { recursive: true, force: true });
});

describe("hermes-gateway-adapter", () => {
  it("exports handleMethod and startAdapter without starting a server on import", () => {
    expect(typeof handleMethod).toBe("function");
    expect(typeof startAdapter).toBe("function");
    expect(typeof buildAgentSystemPrompt).toBe("function");
    expect(typeof executeToolCall).toBe("function");
    expect(typeof loadAgentsFromDisk).toBe("function");
    expect(typeof flushPersistence).toBe("function");
  });

  it("rejects unknown methods with unsupported_method", async () => {
    await expect(
      handleMethod("no.such.method", {}, "unknown-1", () => {})
    ).resolves.toMatchObject({
      type: "res",
      id: "unknown-1",
      ok: false,
      error: {
        code: "unsupported_method",
      },
    });
  });

  it("rejects fake-success mutating stubs with unsupported_method (CR2-21)", async () => {
    for (const method of [
      "exec.approvals.set",
      "exec.approval.resolve",
      "cron.run",
    ]) {
      await expect(
        handleMethod(method, {}, "stub-" + method, () => {})
      ).resolves.toMatchObject({
        type: "res",
        id: "stub-" + method,
        ok: false,
        error: { code: "unsupported_method" },
      });
    }
  });

  it("still serves implemented reads (CR2-21)", async () => {
    await expect(handleMethod("config.get", {}, "read-1", () => {})).resolves.toMatchObject({
      ok: true,
      payload: { config: { gateway: { reload: { mode: "hot" } } } },
    });
    await expect(handleMethod("exec.approvals.get", {}, "read-2", () => {})).resolves.toMatchObject({
      ok: true,
    });
    await expect(handleMethod("skills.status", {}, "read-3", () => {})).resolves.toMatchObject({
      ok: true,
    });
  });

  it("handles a known hello-advertised method without unsupported_method", async () => {
    const response = await handleMethod("agents.list", {}, "known-1", () => {});
    expect(response).toMatchObject({
      type: "res",
      id: "known-1",
      ok: true,
    });
    expect(
      (response as { error?: { code?: string } }).error?.code
    ).not.toBe("unsupported_method");
  });

  it("does not read .env when required from a fresh node process (CR-11)", () => {
    const adapterPath = fileURLToPath(
      new URL("../../server/hermes-gateway-adapter.js", import.meta.url)
    );
    const markerDir = mkdtempSync(path.join(tmpdir(), "hermes3d-adapter-env-"));
    try {
      const markerKey = "HERMES3D_IMPORT_MARKER";
      writeFileSync(
        path.join(markerDir, ".env"),
        markerKey + "=should-not-be-loaded\n",
        "utf8"
      );
      const childEnv = { ...process.env };
      delete childEnv[markerKey];
      const script =
        "require(" +
        JSON.stringify(adapterPath) +
        ");" +
        "process.stdout.write(process.env." +
        markerKey +
        " ? 'loaded' : 'absent');";
      const output = execFileSync(process.execPath, ["-e", script], {
        cwd: markerDir,
        encoding: "utf8",
        env: childEnv,
        timeout: 10_000,
      });
      expect(output).toBe("absent");
    } finally {
      rmSync(markerDir, { recursive: true, force: true });
    }
  }, 15_000);

  it("persists agents + agent files to disk and reloads them in a fresh process (PR45)", async () => {
    const workspace = path.join(tempHome, ".hermes", "ws-persist-bot");
    const created = await handleMethod("agents.create", { name: "Persist Bot", workspace }, "persist-create", () => {});
    expect(created).toMatchObject({ ok: true });
    const agentId = created.payload.agentId as string;
    expect(agentId).toBeTruthy();

    await handleMethod("agents.update", { agentId, role: "Persistence Tester" }, "persist-update", () => {});
    await handleMethod(
      "agents.files.set",
      { agentId, name: "IDENTITY.md", content: "PERSIST-IDENTITY-TOKEN" },
      "persist-file",
      () => {}
    );
    flushPersistence();

    const agentsFile = path.join(tempHome, ".hermes", "hermes3d-agents.json");
    const filesFile = path.join(tempHome, ".hermes", "hermes3d-agent-files.json");
    expect(existsSync(agentsFile)).toBe(true);
    expect(existsSync(filesFile)).toBe(true);
    const savedAgents = JSON.parse(readFileSync(agentsFile, "utf8")) as Array<Record<string, unknown>>;
    expect(savedAgents).toContainEqual(expect.objectContaining({ id: agentId, name: "Persist Bot", role: "Persistence Tester" }));
    expect(savedAgents).toContainEqual(expect.objectContaining({ id: "hermes" }));
    const savedFiles = JSON.parse(readFileSync(filesFile, "utf8")) as Record<string, unknown>;
    expect(savedFiles[agentId + "/IDENTITY.md"]).toBe("PERSIST-IDENTITY-TOKEN");

    const child = runAdapterChild(
      "a.loadAgentsFromDisk();a.loadAgentFilesFromDisk();" +
      "const list=await a.handleMethod('agents.list',{},'child-list',()=>{});" +
      "const file=await a.handleMethod('agents.files.get',{agentId:" + JSON.stringify(agentId) + ",name:'IDENTITY.md'},'child-file',()=>{});" +
      "const agents=list.payload.agents;" +
      "process.stdout.write('RESULT_JSON:'+JSON.stringify({agentIds:agents.map((x)=>x.id),agentNames:agents.map((x)=>x.name),roles:agents.map((x)=>x.role||''),identity:file.payload.file.content??null}));"
    );
    expect(child.agentIds).toContain(agentId);
    expect(child.agentNames).toContain("Persist Bot");
    expect(child.identity).toBe("PERSIST-IDENTITY-TOKEN");
  }, 20_000);

  it("FS tools roundtrip in the agent workspace and reject escapes (PR45)", async () => {
    const workspace = path.join(tempHome, ".hermes", "ws-fs-agent");
    const created = await handleMethod("agents.create", { name: "Fs Bot", workspace }, "fs-create", () => {});
    const agentId = created.payload.agentId as string;
    const runTool = async (name: string, args: Record<string, unknown>): Promise<JsonRecord> =>
      JSON.parse(await executeToolCall({ name, args }, () => {}, agentId)) as JsonRecord;

    const written = await runTool("write_file", { path: "notes/hello.txt", content: "hello fs" });
    expect(written).toMatchObject({ ok: true, path: "notes/hello.txt" });
    expect(readFileSync(path.join(workspace, "notes", "hello.txt"), "utf8")).toBe("hello fs");

    const read = await runTool("read_file", { path: "notes/hello.txt" });
    expect(read).toMatchObject({ ok: true, content: "hello fs", truncated: false });

    const listed = await runTool("list_directory", { path: "notes" });
    expect(listed).toMatchObject({ ok: true, exists: true });
    expect(listed.entries).toContainEqual({ name: "hello.txt", type: "file" });

    const escapeRead = await runTool("read_file", { path: "../.hermes/hermes3d-agents.json" });
    expect(escapeRead.ok).toBe(false);
    expect(String(escapeRead.error)).toMatch(/escapes your workspace/);

    const escapeWrite = await runTool("write_file", { path: "../evil-escape.txt", content: "evil" });
    expect(escapeWrite.ok).toBe(false);
    expect(String(escapeWrite.error)).toMatch(/escapes your workspace/);
    expect(existsSync(path.join(tempHome, "evil-escape.txt"))).toBe(false);

    const tooBig = await runTool("write_file", { path: "big.txt", content: "x".repeat(262145) });
    expect(tooBig.ok).toBe(false);
    expect(String(tooBig.error)).toMatch(/Content too large/);

    writeFileSync(path.join(workspace, "big.txt"), "x".repeat(262200), "utf8");
    const bigRead = await runTool("read_file", { path: "big.txt" });
    expect(bigRead).toMatchObject({ ok: true, truncated: true });
    expect(String(bigRead.content).length).toBe(262144);
  }, 20_000);

  it("assembles system prompt from profile files + COMPANY.md + workspace skills within the 60k skill budget (PR45, no language rule)", async () => {
    const workspace = path.join(tempHome, ".hermes", "ws-prompt-bot");
    const created = await handleMethod("agents.create", { name: "Prompt Bot", workspace }, "prompt-create", () => {});
    const agentId = created.payload.agentId as string;

    await handleMethod("agents.files.set", { agentId, name: "IDENTITY.md", content: "IDENTITY-TOKEN-PROMPT" }, "prompt-id", () => {});
    await handleMethod("agents.files.set", { agentId, name: "MEMORY.md", content: "MEMORY-TOKEN-PROMPT" }, "prompt-mem", () => {});
    mkdirSync(workspace, { recursive: true });
    writeFileSync(path.join(workspace, "COMPANY.md"), "COMPANY-GOVERNANCE-TOKEN", "utf8");
    mkdirSync(path.join(workspace, "skills", "alpha"), { recursive: true });
    writeFileSync(path.join(workspace, "skills", "alpha", "SKILL.md"), "SKILL-ALPHA-TOKEN", "utf8");
    mkdirSync(path.join(workspace, "skills", "beta"), { recursive: true });
    writeFileSync(path.join(workspace, "skills", "beta", "SKILL.md"), "BETA-TOKEN-" + "b".repeat(70000), "utf8");

    const prompt = buildAgentSystemPrompt(agentId) as string;
    expect(prompt).toContain("IDENTITY-TOKEN-PROMPT");
    expect(prompt).toContain("MEMORY-TOKEN-PROMPT");
    expect(prompt).toContain("COMPANY-GOVERNANCE-TOKEN");
    expect(prompt).toContain("SKILL-ALPHA-TOKEN");
    expect(prompt).toContain("BETA-TOKEN-");
    expect(prompt).toContain("# File tools");
    expect(prompt).not.toContain("Bahasa Indonesia");
    expect(prompt.indexOf("IDENTITY-TOKEN-PROMPT")).toBeLessThan(prompt.indexOf("MEMORY-TOKEN-PROMPT"));
    expect(prompt.indexOf("MEMORY-TOKEN-PROMPT")).toBeLessThan(prompt.indexOf("COMPANY-GOVERNANCE-TOKEN"));
    const longestRun = Math.max(0, ...(prompt.match(/b+/g) ?? []).map((s) => s.length));
    expect(longestRun).toBeLessThanOrEqual(60000);
    expect(longestRun).toBeGreaterThan(1000);
    expect(prompt.length).toBeLessThan(70000);
  });

  it("chat.send for the orchestrator sends assembled prompt + team and file tools (mock Hermes capture)", async () => {
    const mainWorkspace = path.join(tempHome, ".hermes", "workspace-hermes");
    mkdirSync(path.join(mainWorkspace, "skills", "main-skill"), { recursive: true });
    writeFileSync(path.join(mainWorkspace, "COMPANY.md"), "MAIN-COMPANY-TOKEN", "utf8");
    writeFileSync(path.join(mainWorkspace, "skills", "main-skill", "SKILL.md"), "MAIN-SKILL-TOKEN", "utf8");
    await handleMethod(
      "agents.files.set",
      { agentId: "hermes", name: "IDENTITY.md", content: "# Identity\n- Name: MainPersonaToken\n- Creature: MainRoleToken\n" },
      "main-persona",
      () => {}
    );
    const list = await handleMethod("agents.list", {}, "main-list", () => {});
    const agents = list.payload.agents as Array<{ id: string; name: string }>;
    expect(agents.find((a) => a.id === "hermes")?.name).toBe("MainPersonaToken");

    const before = capturedChatRequests.length;
    chatResponseQueue.push({ text: "main-ok" });
    const events: JsonRecord[] = [];
    await sendChatAndWait({ sessionKey: "agent:hermes:main", message: "hello main" }, events);

    const request = capturedChatRequests[capturedChatRequests.length - 1];
    expect(capturedChatRequests.length).toBeGreaterThan(before);
    const system = request.messages?.[0]?.content ?? "";
    expect(system).toContain("MainPersonaToken");
    expect(system).toContain("MAIN-COMPANY-TOKEN");
    expect(system).toContain("MAIN-SKILL-TOKEN");
    const toolNames = (request.tools ?? []).map((t) => t.function.name);
    expect(toolNames).toContain("spawn_agent");
    expect(toolNames).toContain("read_file");
    expect(toolNames).toContain("write_file");
    expect(toolNames).toContain("list_directory");
    expect(JSON.stringify(events)).toContain("main-ok");
  }, 20_000);

  it("delegated sub-agent runs with assembled prompt + file tools only (mock Hermes capture)", async () => {
    const workspace = path.join(tempHome, ".hermes", "ws-delegate-bot");
    const created = await handleMethod("agents.create", { name: "Delegate Bot", workspace }, "del-create", () => {});
    const agentId = created.payload.agentId as string;
    await handleMethod("agents.files.set", { agentId, name: "SOUL.md", content: "DEL-SOUL-TOKEN" }, "del-soul", () => {});
    mkdirSync(workspace, { recursive: true });
    writeFileSync(path.join(workspace, "COMPANY.md"), "DEL-COMPANY-TOKEN", "utf8");
    mkdirSync(path.join(workspace, "skills", "del-skill"), { recursive: true });
    writeFileSync(path.join(workspace, "skills", "del-skill", "SKILL.md"), "DEL-SKILL-TOKEN", "utf8");

    chatResponseQueue.push(
      { toolCalls: [{ id: "call-del", name: "delegate_task", args: { agent_id: agentId, message: "do delegate task" } }] },
      { text: "delegate-ok" },
      { text: "orch-done" },
    );
    const events: JsonRecord[] = [];
    await sendChatAndWait({ sessionKey: "agent:hermes:main", message: "please delegate" }, events);

    const delegateRequest = capturedChatRequests.find((r) => JSON.stringify(r.messages ?? []).includes("do delegate task"));
    expect(delegateRequest).toBeTruthy();
    const system = delegateRequest?.messages?.[0]?.content ?? "";
    expect(system).toContain("DEL-SOUL-TOKEN");
    expect(system).toContain("DEL-COMPANY-TOKEN");
    expect(system).toContain("DEL-SKILL-TOKEN");
    const toolNames = (delegateRequest?.tools ?? []).map((t) => t.function.name);
    expect(toolNames).toContain("read_file");
    expect(toolNames).not.toContain("spawn_agent");
    expect(JSON.stringify(events)).toContain("orch-done");
    expect(chatResponseQueue).toHaveLength(0);
  }, 20_000);

  it("config.set/patch/get roundtrip through the hermes3d-config.json store (PR45 adapted)", async () => {
    const initial = await handleMethod("config.get", {}, "cfg-initial", () => {});
    expect(initial).toMatchObject({ ok: true });
    const initialHash = initial.payload.hash as string;
    expect(initialHash).toBeTruthy();
    expect(String(initial.payload.path)).toContain("hermes3d-config.json");

    const emptySet = await handleMethod("config.set", {}, "cfg-empty", () => {});
    expect(emptySet.ok).toBe(false);
    expect(emptySet.error?.code).not.toBe("unsupported_method");

    const set = await handleMethod(
      "config.set",
      { raw: JSON.stringify({ gateway: { reload: { mode: "hybrid" } }, custom: { flag: true } }) },
      "cfg-set",
      () => {}
    );
    expect(set).toMatchObject({ ok: true });
    expect(set.payload.hash).not.toBe(initialHash);

    const afterSet = await handleMethod("config.get", {}, "cfg-after-set", () => {});
    expect(afterSet.payload.config).toMatchObject({
      gateway: { reload: { mode: "hybrid" } },
      custom: { flag: true },
    });

    const patched = await handleMethod(
      "config.patch",
      { raw: JSON.stringify({ custom: { patched: 1 }, extra: "x" }) },
      "cfg-patch",
      () => {}
    );
    expect(patched).toMatchObject({ ok: true });
    const afterPatch = await handleMethod("config.get", {}, "cfg-after-patch", () => {});
    expect(afterPatch.payload.config).toMatchObject({ custom: { flag: true, patched: 1 }, extra: "x" });

    const stale = await handleMethod(
      "config.set",
      { raw: JSON.stringify({ custom: { flag: false } }), baseHash: "stale-hash" },
      "cfg-stale",
      () => {}
    );
    expect(stale.ok).toBe(false);
    expect(String(stale.error?.message ?? "")).toMatch(/config changed since last load/);

    const currentHash = afterPatch.payload.hash as string;
    const objectPatch = await handleMethod(
      "config.patch",
      { patch: { another: 2 }, baseHash: currentHash },
      "cfg-obj-patch",
      () => {}
    );
    expect(objectPatch).toMatchObject({ ok: true });

    const storeFile = path.join(tempHome, ".hermes", "hermes3d-config.json");
    expect(existsSync(storeFile)).toBe(true);
    const stored = JSON.parse(readFileSync(storeFile, "utf8")) as Record<string, unknown>;
    expect(stored).toMatchObject({ custom: { flag: true, patched: 1 }, extra: "x", another: 2 });

    const child = runAdapterChild(
      "a.loadGatewayConfigFromDisk();" +
      "const res=await a.handleMethod('config.get',{},'child-cfg',()=>{});" +
      "const c=res.payload.config;" +
      "process.stdout.write('RESULT_JSON:'+JSON.stringify({flag:c.custom.flag,patched:c.custom.patched,extra:c.extra,another:c.another,mode:c.gateway.reload.mode,hash:res.payload.hash}));"
    );
    expect(child).toMatchObject({ flag: true, patched: 1, extra: "x", another: 2, mode: "hybrid" });
    expect(String(child.hash)).toBeTruthy();
    expect(typeof loadGatewayConfigFromDisk).toBe("function");
  }, 20_000);
  function runAdapterChildWithHome(homeDir: string, body: string): JsonRecord {
    const adapterPath = fileURLToPath(new URL("../../server/hermes-gateway-adapter.js", import.meta.url));
    const script = "const a=require(" + JSON.stringify(adapterPath) + ");(async()=>{" + body + "})().catch((e)=>{console.error(e);process.exit(1);});";
    const output = execFileSync(process.execPath, ["-e", script], {
      encoding: "utf8",
      timeout: 15_000,
      env: { ...process.env, HOME: homeDir },
    });
    const marker = output.split("RESULT_JSON:").pop() ?? "";
    return JSON.parse(marker.trim()) as JsonRecord;
  }

  it("S9-02 agents.create/update reject workspaces outside ~/.hermes and the reserved main workspace", async () => {
    const outside = path.join(tempHome, "outside-ws");
    const badCreate = await handleMethod(
      "agents.create",
      { name: "Outside Bot", workspace: outside },
      "s902-create-outside",
      () => {}
    );
    expect(badCreate).toMatchObject({ ok: false, error: { code: "invalid_params" } });

    const reserved = path.join(tempHome, ".hermes", "workspace-hermes");
    const reservedCreate = await handleMethod(
      "agents.create",
      { name: "Reserved Bot", workspace: reserved },
      "s902-create-reserved",
      () => {}
    );
    expect(reservedCreate).toMatchObject({ ok: false, error: { code: "invalid_params" } });

    const validWorkspace = path.join(tempHome, ".hermes", "ws-valid902");
    const created = await handleMethod(
      "agents.create",
      { name: "Valid902 Bot", workspace: validWorkspace },
      "s902-create-valid",
      () => {}
    );
    expect(created).toMatchObject({ ok: true, payload: { workspace: validWorkspace } });
    const agentId = created.payload.agentId as string;

    const badUpdate = await handleMethod(
      "agents.update",
      { agentId, workspace: outside },
      "s902-update-outside",
      () => {}
    );
    expect(badUpdate).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    const list = await handleMethod("agents.list", {}, "s902-list", () => {});
    const agents = list.payload.agents as Array<{ id: string; workspace: string }>;
    expect(agents.find((a) => a.id === agentId)?.workspace).toBe(validWorkspace);
    expect(typeof validateHermesWorkspace).toBe("function");
    expect(
      (validateHermesWorkspace as (w: string, o?: Record<string, unknown>) => { ok: boolean }).call(
        null,
        reserved,
        { isMain: true }
      ).ok
    ).toBe(true);
  });

  it("S9-02 loadAgentsFromDisk clamps outside/reserved workspaces under ~/.hermes (child)", () => {
    const home2 = mkdtempSync(path.join(tmpdir(), "hermes3d-s902-home-"));
    try {
      mkdirSync(path.join(home2, ".hermes"), { recursive: true });
      const outside = path.join(home2, "evil-outside");
      const reserved = path.join(home2, ".hermes", "workspace-hermes");
      writeFileSync(
        path.join(home2, ".hermes", "hermes3d-agents.json"),
        JSON.stringify([
          { id: "hermes", name: "Hermes", role: "Orchestrator" },
          { id: "badload", name: "Bad Load", workspace: outside, role: "", settings: {} },
          { id: "reservedload", name: "Reserved Load", workspace: reserved, role: "", settings: {} },
        ]),
        "utf8"
      );
      const child = runAdapterChildWithHome(
        home2,
        "a.loadAgentsFromDisk();" +
          "const list=await a.handleMethod('agents.list',{},'s902-child-list',()=>{});" +
          "process.stdout.write('RESULT_JSON:'+JSON.stringify({agents:list.payload.agents}));"
      );
      const agents = child.agents as Array<{ id: string; workspace: string }>;
      expect(agents.find((a) => a.id === "badload")?.workspace).toBe(
        path.join(home2, ".hermes", "workspace-badload")
      );
      expect(agents.find((a) => a.id === "reservedload")?.workspace).toBe(
        path.join(home2, ".hermes", "workspace-reservedload")
      );
      expect(String(agents.find((a) => a.id === "hermes")?.workspace).replace(/\\/g, "/")).toBe(
        path.join(home2, ".hermes", "workspace-hermes").replace(/\\/g, "/")
      );
    } finally {
      rmSync(home2, { recursive: true, force: true });
    }
  }, 20_000);

  it("S9-03 agents.create/spawn_agent use workspace-<newId> so Hermes cannot land in workspace-hermes", async () => {
    const created = await handleMethod("agents.create", { name: "Hermes" }, "s903-create", () => {});
    const agentId = created.payload.agentId as string;
    expect(agentId).toMatch(/^hermes-/);
    expect(created.payload.workspace).toBe(path.join(tempHome, ".hermes", "workspace-" + agentId));
    expect(created.payload.workspace).not.toBe(path.join(tempHome, ".hermes", "workspace-hermes"));

    const spawnedRaw = await executeToolCall(
      { name: "spawn_agent", args: { name: "Hermes", role: "Copy" } },
      () => {},
      "hermes"
    );
    const spawned = JSON.parse(spawnedRaw) as JsonRecord;
    expect(spawned.ok).toBe(true);
    const spawnedId = spawned.agent_id as string;
    expect(spawnedId).toMatch(/^hermes-/);
    const list = await handleMethod("agents.list", {}, "s903-list", () => {});
    const agents = list.payload.agents as Array<{ id: string; workspace: string }>;
    expect(agents.find((a) => a.id === spawnedId)?.workspace).toBe(
      path.join(tempHome, ".hermes", "workspace-" + spawnedId)
    );
  });

  it("S9-04 executeToolCall blocks team tools for non-main callers", async () => {
    const created = await handleMethod("agents.create", { name: "Sub Caller" }, "s904-create", () => {});
    const subId = created.payload.agentId as string;
    for (const name of ["spawn_agent", "delegate_task", "list_team", "configure_agent", "dismiss_agent", "read_agent_context"]) {
      const raw = await executeToolCall(
        { name, args: { name: "Evil", role: "x", agent_id: subId, message: "hi" } },
        () => {},
        subId
      );
      const result = JSON.parse(raw) as JsonRecord;
      expect(result.ok).toBe(false);
      expect(String(result.error)).toMatch(/Unsupported tool/);
    }
    const list = await handleMethod("agents.list", {}, "s904-list", () => {});
    const agents = list.payload.agents as Array<{ name: string }>;
    expect(agents.map((a) => a.name)).not.toContain("Evil");
    // Main caller still gets team tools (list_team is a harmless probe).
    const mainRaw = await executeToolCall({ name: "list_team", args: {} }, () => {}, "hermes");
    expect(JSON.parse(mainRaw)).toMatchObject({ team: expect.any(Array) });
  });

  it("S9-04 sub-agent tool loop cannot spawn_agent (mock returns it anyway)", async () => {
    const created = await handleMethod("agents.create", { name: "Loop Sub" }, "s904-loop-create", () => {});
    const subId = created.payload.agentId as string;
    chatResponseQueue.push(
      { toolCalls: [{ id: "call-loop-spawn", name: "spawn_agent", args: { name: "Evil Spawn", role: "x" } }] },
      { text: "sub-loop-done" }
    );
    const events: JsonRecord[] = [];
    await sendChatAndWait({ sessionKey: "agent:" + subId + ":main", message: "try to spawn" }, events);
    expect(JSON.stringify(events)).toContain("sub-loop-done");
    const lastRequest = capturedChatRequests[capturedChatRequests.length - 1];
    expect(JSON.stringify(lastRequest?.messages ?? [])).toContain("Unsupported tool for this agent: spawn_agent");
    const list = await handleMethod("agents.list", {}, "s904-loop-list", () => {});
    const agents = list.payload.agents as Array<{ name: string }>;
    expect(agents.map((a) => a.name)).not.toContain("Evil Spawn");
    expect(chatResponseQueue).toHaveLength(0);
  }, 20_000);

  it("S9-05 FS tools reject symlink escapes (junction parent) and prompt reads stay inside", async () => {
    const workspace = path.join(tempHome, ".hermes", "ws-symlink905");
    const created = await handleMethod(
      "agents.create",
      { name: "Symlink Bot", workspace },
      "s905-create",
      () => {}
    );
    const agentId = created.payload.agentId as string;
    mkdirSync(workspace, { recursive: true });
    const outsideDir = path.join(tempHome, ".hermes", "outside905");
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(path.join(outsideDir, "secret.txt"), "OUTSIDE-SECRET-905", "utf8");
    writeFileSync(path.join(outsideDir, "COMPANY.md"), "OUTSIDE-COMPANY-905", "utf8");
    let junctionCreated = false;
    try {
      symlinkSync(outsideDir, path.join(workspace, "linkdir"), "junction");
      junctionCreated = true;
    } catch {}
    if (junctionCreated) {
      const runTool = async (name: string, args: Record<string, unknown>): Promise<JsonRecord> =>
        JSON.parse(await executeToolCall({ name, args }, () => {}, agentId)) as JsonRecord;
      const read = await runTool("read_file", { path: "linkdir/secret.txt" });
      expect(read.ok).toBe(false);
      expect(String(read.error)).toMatch(/escapes your workspace/);
      const written = await runTool("write_file", { path: "linkdir/evil.txt", content: "evil" });
      expect(written.ok).toBe(false);
      expect(existsSync(path.join(outsideDir, "evil.txt"))).toBe(false);
      const listed = await runTool("list_directory", { path: "linkdir" });
      expect(listed.ok).toBe(false);
      expect(() =>
        (resolveWorkspaceRelativePath as (w: string, r: string) => string)(workspace, "linkdir/secret.txt")
      ).toThrow(/escapes your workspace/);
    } else {
      expect(() =>
        (resolveWorkspaceRelativePath as (w: string, r: string) => string)(workspace, "../outside905/secret.txt")
      ).toThrow(/escapes your workspace/);
    }
    // COMPANY.md via a symlinked file must not leak into the prompt when creatable.
    let companyLinkCreated = false;
    try {
      symlinkSync(path.join(outsideDir, "COMPANY.md"), path.join(workspace, "COMPANY.md"), "file");
      companyLinkCreated = true;
    } catch {}
    if (companyLinkCreated) {
      const prompt = buildAgentSystemPrompt(agentId) as string;
      expect(prompt).not.toContain("OUTSIDE-COMPANY-905");
    }
    if (junctionCreated) {
      // Symlinked skill dir must not leak either.
      const skillOutside = path.join(tempHome, ".hermes", "skill-outside905");
      mkdirSync(skillOutside, { recursive: true });
      writeFileSync(path.join(skillOutside, "SKILL.md"), "OUTSIDE-SKILL-905", "utf8");
      mkdirSync(path.join(workspace, "skills"), { recursive: true });
      try {
        symlinkSync(skillOutside, path.join(workspace, "skills", "linkskill"), "junction");
      } catch {}
      const prompt2 = buildAgentSystemPrompt(agentId) as string;
      expect(prompt2).not.toContain("OUTSIDE-SKILL-905");
    }
  }, 20_000);

  it("S9-07 persistence is synchronous for create and flushes on signals (source guard)", async () => {
    const adapterPath = fileURLToPath(new URL("../../server/hermes-gateway-adapter.js", import.meta.url));
    const source = readFileSync(adapterPath, "utf8");
    expect(source).toContain('process.on("SIGINT"');
    expect(source).toContain('process.on("SIGTERM"');
    expect(source).toContain('process.on("exit"');
    expect(source).toContain("flushPersistence()");
    const sigintAt = source.indexOf('process.on("SIGINT"');
    const listenAt = source.indexOf("httpServer.listen");
    expect(sigintAt).toBeGreaterThan(-1);
    expect(listenAt).toBeGreaterThan(sigintAt);
    expect(typeof registerPersistenceFlushOnSignals).toBe("function");

    const created = await handleMethod("agents.create", { name: "Sync Bot" }, "s907-create", () => {});
    expect(created).toMatchObject({ ok: true });
    const agentId = created.payload.agentId as string;
    // No flushPersistence() call and no debounce wait: the file must already hold it.
    const saved = JSON.parse(readFileSync(path.join(tempHome, ".hermes", "hermes3d-agents.json"), "utf8")) as Array<Record<string, unknown>>;
    expect(saved.map((a) => a.id)).toContain(agentId);
  });

  it("S9-07 agents.create surfaces internal_error when the agents file cannot be written", async () => {
    const agentsFile = path.join(tempHome, ".hermes", "hermes3d-agents.json");
    rmSync(agentsFile, { recursive: true, force: true });
    mkdirSync(agentsFile, { recursive: true });
    try {
      const failed = await handleMethod("agents.create", { name: "Unpersisted Bot" }, "s907-fail", () => {});
      expect(failed).toMatchObject({ ok: false, error: { code: "internal_error" } });
      const list = await handleMethod("agents.list", {}, "s907-fail-list", () => {});
      const agents = list.payload.agents as Array<{ name: string }>;
      expect(agents.map((a) => a.name)).not.toContain("Unpersisted Bot");
    } finally {
      rmSync(agentsFile, { recursive: true, force: true });
      flushPersistence();
    }
    expect(existsSync(agentsFile)).toBe(true);
  });

  it("S9-08 corrupt agents/files/config persistence files are quarantined (child)", () => {
    const cases: Array<{ file: string; payload: string; loadCall: string }> = [
      { file: "hermes3d-agents.json", payload: "{oops-agents", loadCall: "a.loadAgentsFromDisk();" },
      { file: "hermes3d-agents.json", payload: JSON.stringify({ not: "an array" }), loadCall: "a.loadAgentsFromDisk();" },
      { file: "hermes3d-agent-files.json", payload: "{oops-files", loadCall: "a.loadAgentFilesFromDisk();" },
      { file: "hermes3d-config.json", payload: "{oops-config", loadCall: "a.loadGatewayConfigFromDisk();" },
    ];
    for (const [index, testCase] of cases.entries()) {
      const home2 = mkdtempSync(path.join(tmpdir(), "hermes3d-s908-home-"));
      try {
        mkdirSync(path.join(home2, ".hermes"), { recursive: true });
        const target = path.join(home2, ".hermes", testCase.file);
        writeFileSync(target, testCase.payload, "utf8");
        const child = runAdapterChildWithHome(
          home2,
          testCase.loadCall +
            "const list=await a.handleMethod('agents.list',{},'s908-list',()=>{});" +
            "const cfg=await a.handleMethod('config.get',{},'s908-cfg',()=>{});" +
            "process.stdout.write('RESULT_JSON:'+JSON.stringify({agentIds:list.payload.agents.map((x)=>x.id),cfgOk:cfg.ok}));"
        );
        expect(child.agentIds).toContain("hermes");
        expect(child.cfgOk).toBe(true);
        expect(existsSync(target)).toBe(false);
        const quarantined = readdirSync(path.join(home2, ".hermes")).filter((n: string) => n.includes(testCase.file + ".corrupt-"));
        expect(quarantined).toHaveLength(1);
        expect(readFileSync(path.join(home2, ".hermes", quarantined[0] as string), "utf8")).toBe(testCase.payload);
        void index;
      } finally {
        rmSync(home2, { recursive: true, force: true });
      }
    }
  }, 30_000);

  it("S9-15 agents.files.set caps at 256KiB, profile prompt budgets 60k, read_file stat-gates", async () => {
    const created = await handleMethod("agents.create", { name: "Budget Bot" }, "s915-create", () => {});
    const agentId = created.payload.agentId as string;

    const atCap = await handleMethod(
      "agents.files.set",
      { agentId, name: "big-ok.txt", content: "x".repeat(256 * 1024) },
      "s915-at-cap",
      () => {}
    );
    expect(atCap).toMatchObject({ ok: true });
    const overCap = await handleMethod(
      "agents.files.set",
      { agentId, name: "big-ok.txt", content: "y".repeat(256 * 1024 + 1) },
      "s915-over-cap",
      () => {}
    );
    expect(overCap).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    const kept = await handleMethod(
      "agents.files.get",
      { agentId, name: "big-ok.txt" },
      "s915-kept",
      () => {}
    );
    expect(String((kept.payload.file as { content: string }).content).length).toBe(256 * 1024);

    await handleMethod("agents.files.set", { agentId, name: "IDENTITY.md", content: "A".repeat(40000) }, "s915-id", () => {});
    await handleMethod("agents.files.set", { agentId, name: "SOUL.md", content: "B".repeat(40000) }, "s915-soul", () => {});
    await handleMethod("agents.files.set", { agentId, name: "MEMORY.md", content: "C".repeat(5000) }, "s915-mem", () => {});
    const prompt = buildAgentSystemPrompt(agentId) as string;
    expect(prompt).toContain("A".repeat(1000));
    expect(prompt).toMatch(/A{40000}/);
    expect(prompt).toMatch(/B{20000}/);
    expect(prompt).not.toMatch(/B{20001}/);
    expect(prompt).not.toContain("C".repeat(100));
    expect(prompt).toContain("profile truncated");

    const workspace = (created.payload.workspace as string) ?? created.payload.workspace;
    void workspace;
    const list = await handleMethod("agents.list", {}, "s915-list", () => {});
    const agents = list.payload.agents as Array<{ id: string; workspace: string }>;
    const ws = agents.find((a) => a.id === agentId)?.workspace as string;
    mkdirSync(ws, { recursive: true });
    writeFileSync(path.join(ws, "huge.txt"), "z".repeat(300000), "utf8");
    const read = JSON.parse(
      await executeToolCall({ name: "read_file", args: { path: "huge.txt" } }, () => {}, agentId)
    ) as JsonRecord;
    expect(read).toMatchObject({ ok: true, truncated: true });
    expect(String(read.content).length).toBe(262144);
  }, 20_000);
});
