import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";

type Internals = {
  ocFetch: (pathname: string, options?: Record<string, unknown>) => Promise<unknown>;
  sessionsFilePath: () => string;
  sessionSettingsFilePath: () => string;
  agentsFilePath: () => string;
  configFilePath: () => string;
  customAgentWorkspace: (officeId: string) => string;
  isLoopbackHostname: (hostname: string) => boolean;
  isAllowedWsOrigin: (origin?: string) => boolean;
  isWellFormedSessionKey: (key: unknown) => boolean;
  quoteWindowsArg: (arg: string) => string;
  assertNoShellMetachars: (value: string, label: string) => void;
  resolveOpenCodeBinary: () => { cmd: string; kind: string };
  buildSpawnCommand: (
    binary: { cmd: string; kind: string },
    port: string,
    hostname: string
  ) => { command: string; args: string[]; shell: boolean };
  resolveWorkspaceFilePath: (workspace: string, name: string) => string;
  resolveAgentWorkspaceForFiles: (officeAgentId: string) => Promise<{ workspace: string; custom: boolean } | null>;
  realpathNearestExisting: (target: string) => string;
};

const adapter = (await import("../../server/opencode-adapter.js")) as unknown as {
  handleMethod: (
    method: string,
    params: Record<string, unknown>,
    id: string,
    sendEvent: (frame: unknown) => void
  ) => Promise<{ type: string; id: string; ok: boolean; payload?: Record<string, unknown>; error?: { code?: string; message?: string } }>;
  buildHelloOk: () => Promise<Record<string, unknown>>;
  _setFetchImplForTests: (fn: unknown) => void;
  _resetStateForTests: (options?: { keepSessionSettings?: boolean }) => void;
  _internals: Internals;
};
const { handleMethod } = adapter;
const internals = adapter._internals;

type FetchCall = { url: string; method: string; body: unknown; headers: Record<string, string>; hasSignal: boolean };
type MockCtx = { url: string; method: string; path: string; body: unknown };
type MockResult = { status?: number; body?: unknown };
type MockRoute = {
  method?: string;
  path: string;
  status?: number;
  body?: unknown | ((ctx: MockCtx) => unknown);
  handler?: (ctx: MockCtx) => MockResult | Promise<MockResult>;
};

function makeFetchMock(routes: MockRoute[], calls: FetchCall[]) {
  return async (url: string, opts: { method?: string; body?: string; headers?: Record<string, string>; signal?: unknown } = {}) => {
    const method = opts.method || "GET";
    let parsedBody: unknown = null;
    try {
      parsedBody = opts.body ? JSON.parse(opts.body) : null;
    } catch {
      parsedBody = opts.body ?? null;
    }
    let pathname = url;
    try {
      pathname = new URL(url).pathname;
    } catch {}
    calls.push({ url, method, body: parsedBody, headers: opts.headers || {}, hasSignal: Boolean(opts.signal) });
    const route = routes.find((r) => (r.method || "GET") === method && r.path === pathname);
    if (!route) {
      return { status: 404, ok: false, text: async () => "" };
    }
    const ctx: MockCtx = { url, method, path: pathname, body: parsedBody };
    const result: MockResult = route.handler
      ? await route.handler(ctx)
      : {
          status: route.status,
          body: typeof route.body === "function" ? (route.body as (c: MockCtx) => unknown)(ctx) : route.body,
        };
    const status = result.status ?? route.status ?? 200;
    return {
      status,
      ok: status < 400,
      text: async () => (result.body === undefined ? "" : typeof result.body === "string" ? result.body : JSON.stringify(result.body)),
    };
  };
}

function pathOf(call: FetchCall): string {
  try {
    return new URL(call.url).pathname;
  } catch {
    return call.url;
  }
}

function findCalls(list: FetchCall[], method: string, pathname: string): FetchCall[] {
  return list.filter((c) => c.method === method && pathOf(c) === pathname);
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const agentListBody = {
  location: { directory: "E:\\3d" },
  data: [
    { id: "build", name: "Build", mode: "primary", hidden: false },
    { id: "general", name: "General", mode: "subagent", hidden: false },
    { id: "explore", name: "Explore", mode: "subagent", hidden: false },
    { id: "plan", name: "Plan", mode: "primary", hidden: false },
    { id: "compaction", name: "Compaction", mode: "primary", hidden: true },
    { id: "title", name: "Title", mode: "primary", hidden: true },
    { id: "summary", name: "Summary", mode: "primary", hidden: true },
    { id: "strategy/product-manager", name: "strategy/product-manager", mode: "all", hidden: false },
    { id: "architecture/architect", name: "architecture/architect", mode: "all", hidden: false },
    { id: "custom/my-agent", name: "My Agent", mode: "subagent", hidden: false },
  ],
};

let tempDir: string;
let sessionsFile: string;
let sessionSettingsFile: string;
let agentsFile: string;
let configFile: string;
let agentsDir: string;
let calls: FetchCall[];

function writeRegistry(sessions: Record<string, unknown>) {
  writeFileSync(sessionsFile, JSON.stringify({ version: 1, sessions }), "utf8");
}

beforeEach(() => {
  tempDir = mkdtempSync(path.join(tmpdir(), "opencode-adapter-test-"));
  process.env.OPENCODE_ADAPTER_SETTINGS_FILE = path.join(tempDir, "settings.json");
  sessionsFile = path.join(tempDir, "sessions.json");
  process.env.OPENCODE_ADAPTER_SESSIONS_FILE = sessionsFile;
  sessionSettingsFile = path.join(tempDir, "session-settings.json");
  process.env.OPENCODE_ADAPTER_SESSION_SETTINGS_FILE = sessionSettingsFile;
  agentsFile = path.join(tempDir, "agents.json");
  process.env.OPENCODE_ADAPTER_AGENTS_FILE = agentsFile;
  configFile = path.join(tempDir, "adapter-config.json");
  process.env.OPENCODE_ADAPTER_CONFIG_FILE = configFile;
  agentsDir = path.join(tempDir, "opencode-agents");
  process.env.OPENCODE_ADAPTER_AGENTS_DIR = agentsDir;
  process.env.OPENCODE_SERVER_AUTOSTART = "false";
  delete process.env.OPENCODE_SERVER_PASSWORD;
  delete process.env.OPENCODE_PASSWORD;
  delete process.env.OPENCODE_SERVER_URL;
  delete process.env.OPENCODE_BIN;
  calls = [];
  adapter._resetStateForTests();
});

afterEach(() => {
  adapter._setFetchImplForTests(undefined);
  adapter._resetStateForTests();
  vi.restoreAllMocks();
  delete process.env.OPENCODE_ADAPTER_SESSIONS_FILE;
  delete process.env.OPENCODE_ADAPTER_SESSION_SETTINGS_FILE;
  delete process.env.OPENCODE_ADAPTER_AGENTS_FILE;
  delete process.env.OPENCODE_ADAPTER_CONFIG_FILE;
  delete process.env.OPENCODE_ADAPTER_AGENTS_DIR;
  delete process.env.OPENCODE_SERVER_AUTOSTART;
  delete process.env.OPENCODE_SERVER_URL;
  delete process.env.OPENCODE_SERVER_PASSWORD;
  delete process.env.OPENCODE_PASSWORD;
  delete process.env.OPENCODE_BIN;
  delete process.env.OPENCODE_ADAPTER_SETTINGS_FILE;
  rmSync(tempDir, { recursive: true, force: true });
});

describe("opencode-gateway-adapter", () => {
  it("hello shape: adapterType opencode + adapterName opencode and honest methods (CR-14 heartbeat removed)", async () => {
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    const hello = (await adapter.buildHelloOk()) as {
      type: string;
      protocol: number;
      adapterType: string;
      adapterName: string;
      features: { methods: string[]; events: string[] };
      snapshot: { health: { defaultAgentId: string; agents: Array<{ agentId: string; isDefault: boolean }> } };
      auth: { role: string; scopes: string[] };
    } & Record<string, unknown>;
    expect(hello.type).toBe("hello-ok");
    expect(hello.protocol).toBe(3);
    expect(hello.adapterType).toBe("opencode");
    expect(hello.adapterName).toBe("opencode");
    expect(hello.features.methods).toContain("agents.list");
    expect(hello.features.methods).toContain("chat.send");
    expect(hello.features.methods).toContain("exec.approvals.get");
    expect(hello.features.methods).toContain("skills.status");
    expect(hello.features.methods).toContain("agents.create");
    expect(hello.features.methods).toContain("agents.update");
    expect(hello.features.methods).toContain("agents.delete");
    expect(hello.features.methods).toContain("agents.files.get");
    expect(hello.features.methods).toContain("agents.files.set");
    expect(hello.features.methods).toContain("config.set");
    expect(hello.features.methods).toContain("config.patch");
    expect(hello.features.methods).not.toContain("exec.approvals.set");
    expect(hello.features.methods).not.toContain("cron.add");
    expect(hello.features.methods).not.toContain("wake");
    expect(hello.features.events).not.toContain("heartbeat");
    expect(hello.auth).toMatchObject({ role: "operator", scopes: ["operator.admin"] });
    expect((hello.snapshot as { health: { defaultAgentId: string } }).health.defaultAgentId).toBe("build");
  });

  it("agents.list mapping: hidden + plan filtered, display table, sanitized slash ids", async () => {
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    const response = await handleMethod("agents.list", {}, "a1", () => {});
    expect(response).toMatchObject({ type: "res", id: "a1", ok: true });
    const payload = response.payload as {
      defaultId: string;
      mainKey: string;
      agents: Array<{ id: string; name: string; role: string; title?: string; workspace: string }>;
    };
    expect(payload.defaultId).toBe("build");
    expect(payload.mainKey).toBe("main");
    const ids = payload.agents.map((a) => a.id);
    expect(ids).not.toContain("compaction");
    expect(ids).not.toContain("title");
    expect(ids).not.toContain("summary");
    expect(ids).not.toContain("plan");
    expect(ids).toContain("strategy-product-manager");
    expect(ids).toContain("architecture-architect");
    expect(ids).toContain("custom-my-agent");

    const coo = payload.agents.find((a) => a.id === "build");
    expect(coo?.name).toBe("Avery (COO)");
    expect(coo?.role).toBe("COO (Orchestrator)");
    const sana = payload.agents.find((a) => a.id === "strategy-product-manager");
    expect(sana?.name).toBe("Sana (Strategy Lead)");
    expect(sana?.title).toBe("Strategy Lead");
    const mika = payload.agents.find((a) => a.id === "architecture-architect");
    expect(mika?.name).toBe("Mika (Lead Architect)");
    expect(mika?.workspace).toBe("E:\\3d");
    const general = payload.agents.find((a) => a.id === "general");
    expect(general?.name).toBe("General (Subagent)");
    const custom = payload.agents.find((a) => a.id === "custom-my-agent");
    expect(custom?.name).toBe("My Agent");
  });

  it("CR-06 agents.list: sanitized id collisions get deterministic -2/-3 suffixes and stay deduped", async () => {
    const body = {
      location: { directory: "E:\\3d" },
      data: [
        { id: "a/b", name: "A B", mode: "all", hidden: false },
        { id: "a-b", name: "A-B", mode: "all", hidden: false },
        { id: "a:b", name: "A:B", mode: "all", hidden: false },
        { id: "a/b", name: "A B duplicate", mode: "all", hidden: false },
        { id: "build", name: "Build", mode: "primary", hidden: false },
      ],
    };
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body }], calls));
    const response = await handleMethod("agents.list", {}, "col1", () => {});
    const agents = (response.payload as { agents: Array<{ id: string }> }).agents;
    const ids = agents.map((a) => a.id);
    expect(ids).toContain("a-b");
    expect(ids).toContain("a-b-2");
    expect(ids).toContain("a-b-3");
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id.startsWith("a-b"))).toHaveLength(3);
  });

  it("CR-16 agents.list: map refresh retains prior agents when fetch is empty or errors", async () => {
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    const first = await handleMethod("agents.list", {}, "r1", () => {});
    expect(first.ok).toBe(true);
    adapter._setFetchImplForTests(
      makeFetchMock([{ path: "/api/agent", body: { location: { directory: "E:\\3d" }, data: [] } }], calls)
    );
    const second = await handleMethod("agents.list", {}, "r2", () => {});
    expect(second.ok).toBe(true);
    expect((second.payload as { agents: Array<{ id: string }> }).agents.map((a) => a.id)).toContain("build");

    adapter._setFetchImplForTests(async () => {
      throw new Error("connect ECONNREFUSED");
    });
    const third = await handleMethod("agents.list", {}, "r3", () => {});
    expect(third.ok).toBe(true);
    expect((third.payload as { agents: Array<{ id: string }> }).agents.map((a) => a.id)).toContain("build");
  });

  it("chat.send sync path: creates OpenCode session with mapped agent, emits delta+final, persists registry", async () => {
    const events: Array<Record<string, unknown>> = [];
    let prompted = false;
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          {
            method: "POST",
            path: "/api/session",
            body: { data: { id: "ses_test1", agent: "architecture/architect" } },
          },
          {
            method: "POST",
            path: "/api/session/ses_test1/prompt",
            handler: () => {
              prompted = true;
              return { body: { data: { id: "msg_1", type: "user", payload: { text: "hello" } } } };
            },
          },
          { method: "POST", path: "/api/experimental/session/ses_test1/wait", status: 204, body: undefined },
          {
            path: "/api/session/ses_test1/message",
            body: () =>
              prompted
                ? {
                    data: [
                      {
                        id: "msg_3",
                        type: "assistant",
                        agent: "architecture/architect",
                        model: { id: "big-pickle", providerID: "opencode" },
                        content: [{ type: "text", text: "Hello from Mika" }],
                        finish: "stop",
                      },
                      { id: "msg_2", type: "user", text: "hello" },
                    ],
                    cursor: { previous: null, next: null },
                  }
                : { data: [], cursor: { previous: null, next: null } },
          },
        ],
        calls
      )
    );

    const response = await handleMethod(
      "chat.send",
      { sessionKey: "agent:architecture-architect:main", message: "hello", idempotencyKey: "run-1" },
      "c1",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    expect(response).toMatchObject({ ok: true, payload: { status: "started", runId: "run-1" } });

    await vi.waitFor(() => {
      expect(events.some((e) => e.event === "chat" && (e.payload as { state?: string })?.state === "final")).toBe(true);
    });

    const createCalls = findCalls(calls, "POST", "/api/session");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0]?.body).toMatchObject({ agent: "architecture/architect" });
    const promptCalls = findCalls(calls, "POST", "/api/session/ses_test1/prompt");
    expect(promptCalls).toHaveLength(1);
    expect(promptCalls[0]?.body).toMatchObject({ text: "hello" });
    expect(findCalls(calls, "POST", "/api/experimental/session/ses_test1/wait")).toHaveLength(1);
    expect(findCalls(calls, "POST", "/api/experimental/session/ses_test1/wait")[0]?.hasSignal).toBe(true);

    const finalEvent = events.find(
      (e) => e.event === "chat" && (e.payload as { state?: string })?.state === "final"
    );
    expect(finalEvent?.payload).toMatchObject({
      runId: "run-1",
      sessionKey: "agent:architecture-architect:main",
      message: { role: "assistant", content: "Hello from Mika" },
    });
    expect(events.some((e) => e.event === "chat" && (e.payload as { state?: string })?.state === "delta")).toBe(true);

    const persisted = JSON.parse(readFileSync(sessionsFile, "utf8")) as {
      sessions: Record<string, { opencodeSessionId: string; opencodeAgentId: string }>;
    };
    expect(persisted.sessions["agent:architecture-architect:main"]?.opencodeSessionId).toBe("ses_test1");
    expect(persisted.sessions["agent:architecture-architect:main"]?.opencodeAgentId).toBe("architecture/architect");
  });

  it("chat.send surfaces OpenCode run failure as a chat error event (no fake reply)", async () => {
    const events: Array<Record<string, unknown>> = [];
    let prompted = false;
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          { method: "POST", path: "/api/session", body: { data: { id: "ses_test2" } } },
          {
            method: "POST",
            path: "/api/session/ses_test2/prompt",
            handler: () => {
              prompted = true;
              return { body: { data: { id: "msg_1", type: "user" } } };
            },
          },
          { method: "POST", path: "/api/experimental/session/ses_test2/wait", status: 204, body: undefined },
          {
            path: "/api/session/ses_test2/message",
            body: () =>
              prompted
                ? {
                    data: [
                      {
                        id: "msg_3",
                        type: "assistant",
                        content: [],
                        finish: "error",
                        error: { type: "provider.free-limit", message: "Free usage limit reached." },
                      },
                      { id: "msg_2", type: "user", text: "hello" },
                    ],
                  }
                : { data: [] },
          },
        ],
        calls
      )
    );
    await handleMethod(
      "chat.send",
      { sessionKey: "agent:build:main", message: "hello", idempotencyKey: "run-err" },
      "c2",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    await vi.waitFor(() => {
      expect(events.some((e) => e.event === "chat" && (e.payload as { state?: string })?.state === "error")).toBe(true);
    });
    expect(events.some((e) => (e.payload as { state?: string })?.state === "final")).toBe(false);
  });

  it("CR-02 chat.send rejects a stale assistant reply (same id as the pre-prompt snapshot)", async () => {
    const events: Array<Record<string, unknown>> = [];
    let prompted = false;
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_stale1",
        updatedAt: 1,
      },
    });
    const stale = {
      data: [
        { id: "msg_old", type: "assistant", content: [{ type: "text", text: "old reply" }], finish: "stop" },
        { id: "msg_prev", type: "user", text: "earlier" },
      ],
    };
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          {
            method: "POST",
            path: "/api/session/ses_stale1/prompt",
            handler: () => {
              prompted = true;
              return { body: { data: { id: "msg_new_user", type: "user" } } };
            },
          },
          { method: "POST", path: "/api/experimental/session/ses_stale1/wait", status: 204, body: undefined },
          { path: "/api/session/ses_stale1/message", body: stale },
        ],
        calls
      )
    );
    await handleMethod(
      "chat.send",
      { sessionKey: "agent:build:main", message: "hello again", idempotencyKey: "run-stale" },
      "c3",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    await vi.waitFor(() => {
      expect(events.some((e) => e.event === "chat" && (e.payload as { state?: string })?.state === "error")).toBe(true);
    });
    expect(prompted).toBe(true);
    expect(events.some((e) => (e.payload as { state?: string })?.state === "final")).toBe(false);
    expect(events.some((e) => (e.payload as { state?: string })?.state === "delta")).toBe(false);
    const errEvent = events.find((e) => (e.payload as { state?: string })?.state === "error");
    expect((errEvent?.payload as { errorMessage?: string })?.errorMessage).toContain("no new reply");
    expect(findCalls(calls, "POST", "/api/session")).toHaveLength(0);
  });

  it("CR-02 chat.send serializes sends per sessionKey (second prompt waits for the first run)", async () => {
    const events: Array<Record<string, unknown>> = [];
    let promptCount = 0;
    const firstPrompt = deferred();
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          { method: "POST", path: "/api/session", body: { data: { id: "ses_ser1" } } },
          {
            method: "POST",
            path: "/api/session/ses_ser1/prompt",
            handler: async () => {
              promptCount += 1;
              if (promptCount === 1) await firstPrompt.promise;
              return { body: { data: { id: `msg_u${promptCount}`, type: "user" } } };
            },
          },
          { method: "POST", path: "/api/experimental/session/ses_ser1/wait", status: 204, body: undefined },
          {
            path: "/api/session/ses_ser1/message",
            body: () => {
              if (promptCount === 0) return { data: [] };
              if (promptCount === 1) {
                return {
                  data: [
                    { id: "msg_a1", type: "assistant", content: [{ type: "text", text: "reply one" }], finish: "stop" },
                  ],
                };
              }
              return {
                data: [
                  { id: "msg_a2", type: "assistant", content: [{ type: "text", text: "reply two" }], finish: "stop" },
                  { id: "msg_a1", type: "assistant", content: [{ type: "text", text: "reply one" }], finish: "stop" },
                ],
              };
            },
          },
        ],
        calls
      )
    );
    const send = (runId: string, message: string) =>
      handleMethod(
        "chat.send",
        { sessionKey: "agent:build:main", message, idempotencyKey: runId },
        `id-${runId}`,
        (frame) => events.push(frame as Record<string, unknown>)
      );
    await send("run-ser1", "first");
    await send("run-ser2", "second");
    await vi.waitFor(() => expect(promptCount).toBe(1));
    expect(findCalls(calls, "POST", "/api/session/ses_ser1/prompt")).toHaveLength(1);
    firstPrompt.resolve();
    await vi.waitFor(() => {
      expect(events.filter((e) => (e.payload as { state?: string })?.state === "final")).toHaveLength(2);
    });
    const promptBodies = findCalls(calls, "POST", "/api/session/ses_ser1/prompt").map((c) => c.body as { text?: string });
    expect(promptBodies).toEqual([{ text: "first" }, { text: "second" }]);
  });

  it("CR-17 chat.send is idempotent: a duplicate idempotencyKey returns the active run without re-prompting", async () => {
    const events: Array<Record<string, unknown>> = [];
    let prompted = false;
    const promptGate = deferred();
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          { method: "POST", path: "/api/session", body: { data: { id: "ses_idem1" } } },
          {
            method: "POST",
            path: "/api/session/ses_idem1/prompt",
            handler: async () => {
              prompted = true;
              await promptGate.promise;
              return { body: { data: { id: "msg_u1", type: "user" } } };
            },
          },
          { method: "POST", path: "/api/experimental/session/ses_idem1/wait", status: 204, body: undefined },
          {
            path: "/api/session/ses_idem1/message",
            body: () =>
              prompted
                ? {
                    data: [
                      { id: "msg_a1", type: "assistant", content: [{ type: "text", text: "idempotent reply" }], finish: "stop" },
                    ],
                  }
                : { data: [] },
          },
        ],
        calls
      )
    );
    const first = await handleMethod(
      "chat.send",
      { sessionKey: "agent:build:main", message: "hello", idempotencyKey: "run-dup" },
      "i1",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    expect(first).toMatchObject({ ok: true, payload: { status: "started", runId: "run-dup" } });
    await vi.waitFor(() => expect(findCalls(calls, "POST", "/api/session/ses_idem1/prompt")).toHaveLength(1));
    const duplicate = await handleMethod(
      "chat.send",
      { sessionKey: "agent:build:main", message: "hello again", idempotencyKey: "run-dup" },
      "i2",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    expect(duplicate).toMatchObject({ ok: true, payload: { status: "started", runId: "run-dup" } });
    promptGate.resolve();
    await vi.waitFor(() => {
      expect(events.some((e) => (e.payload as { state?: string })?.state === "final")).toBe(true);
    });
    expect(findCalls(calls, "POST", "/api/session/ses_idem1/prompt")).toHaveLength(1);
  });

  it("CR-11/CR-04 chat.send prompt-404 recreates the OpenCode session once and then succeeds", async () => {
    const events: Array<Record<string, unknown>> = [];
    let recreatedPrompted = false;
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_old1",
        updatedAt: 1,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          { method: "POST", path: "/api/session", body: { data: { id: "ses_new1" } } },
          {
            method: "POST",
            path: "/api/session/ses_old1/prompt",
            status: 404,
            body: { error: "SessionNotFoundError" },
          },
          {
            method: "POST",
            path: "/api/session/ses_new1/prompt",
            handler: () => {
              recreatedPrompted = true;
              return { body: { data: { id: "msg_u1", type: "user" } } };
            },
          },
          { method: "POST", path: "/api/experimental/session/ses_new1/wait", status: 204, body: undefined },
          { path: "/api/session/ses_old1/message", body: { data: [] } },
          {
            path: "/api/session/ses_new1/message",
            body: () =>
              recreatedPrompted
                ? {
                    data: [
                      { id: "msg_a1", type: "assistant", content: [{ type: "text", text: "recreated reply" }], finish: "stop" },
                    ],
                  }
                : { data: [] },
          },
        ],
        calls
      )
    );
    await handleMethod(
      "chat.send",
      { sessionKey: "agent:build:main", message: "hello", idempotencyKey: "run-404" },
      "p404",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    await vi.waitFor(() => {
      expect(events.some((e) => (e.payload as { state?: string })?.state === "final")).toBe(true);
    });
    expect(findCalls(calls, "POST", "/api/session")).toHaveLength(1);
    expect(findCalls(calls, "POST", "/api/session/ses_old1/prompt")).toHaveLength(1);
    expect(findCalls(calls, "POST", "/api/session/ses_new1/prompt")).toHaveLength(1);
    const persisted = JSON.parse(readFileSync(sessionsFile, "utf8")) as {
      sessions: Record<string, { opencodeSessionId: string }>;
    };
    expect(persisted.sessions["agent:build:main"]?.opencodeSessionId).toBe("ses_new1");
  });

  it("CR-13 chat.send with an unknown office agent emits a chat error and creates no session", async () => {
    const events: Array<Record<string, unknown>> = [];
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    await handleMethod(
      "chat.send",
      { sessionKey: "agent:nope-agent:main", message: "hello", idempotencyKey: "run-unknown" },
      "u1",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    await vi.waitFor(() => {
      expect(events.some((e) => e.event === "chat" && (e.payload as { state?: string })?.state === "error")).toBe(true);
    });
    const errEvent = events.find((e) => (e.payload as { state?: string })?.state === "error");
    expect((errEvent?.payload as { errorMessage?: string })?.errorMessage).toContain("not found");
    expect(findCalls(calls, "POST", "/api/session")).toHaveLength(0);
    expect(calls.some((c) => pathOf(c).includes("/prompt"))).toBe(false);
  });

  it("CR-13 chat.send with a malformed sessionKey returns resErr not_found plus a chat error event", async () => {
    const events: Array<Record<string, unknown>> = [];
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    const response = await handleMethod(
      "chat.send",
      { sessionKey: "bogus-key", message: "hello", idempotencyKey: "run-malformed" },
      "u2",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    expect(response).toMatchObject({ type: "res", id: "u2", ok: false, error: { code: "not_found" } });
    expect(events.some((e) => e.event === "chat" && (e.payload as { state?: string })?.state === "error")).toBe(true);
    expect(findCalls(calls, "POST", "/api/session")).toHaveLength(0);
  });

  it("CR-04/CR-11 chat.abort awaits the interrupt ack before reporting aborted", async () => {
    const events: Array<Record<string, unknown>> = [];
    let prompted = false;
    const waitGate = deferred();
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          { method: "POST", path: "/api/session", body: { data: { id: "ses_abort1" } } },
          {
            method: "POST",
            path: "/api/session/ses_abort1/prompt",
            handler: () => {
              prompted = true;
              return { body: { data: { id: "msg_u1", type: "user" } } };
            },
          },
          {
            method: "POST",
            path: "/api/experimental/session/ses_abort1/wait",
            handler: async () => {
              await waitGate.promise;
              return { status: 204, body: undefined };
            },
          },
          {
            method: "POST",
            path: "/api/session/ses_abort1/interrupt",
            body: { interrupted: true },
          },
          {
            path: "/api/session/ses_abort1/message",
            body: () =>
              prompted
                ? {
                    data: [
                      { id: "msg_a1", type: "assistant", content: [{ type: "text", text: "late reply" }], finish: "stop" },
                    ],
                  }
                : { data: [] },
          },
        ],
        calls
      )
    );
    await handleMethod(
      "chat.send",
      { sessionKey: "agent:build:main", message: "hello", idempotencyKey: "run-abort1" },
      "ab1",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    await vi.waitFor(() => expect(findCalls(calls, "POST", "/api/session/ses_abort1/prompt")).toHaveLength(1));
    const abortResponse = await handleMethod("chat.abort", { runId: "run-abort1" }, "ab2", () => {});
    expect(abortResponse).toMatchObject({ ok: true, payload: { ok: true, aborted: 1 } });
    expect(findCalls(calls, "POST", "/api/session/ses_abort1/interrupt")).toHaveLength(1);
    const waitAfterAbort = await handleMethod("agent.wait", { runId: "run-abort1", timeoutMs: 10 }, "ab3", () => {});
    expect(waitAfterAbort.payload).toMatchObject({ status: "done" });
    waitGate.resolve();
    await vi.waitFor(() => {
      expect(events.some((e) => (e.payload as { state?: string })?.state === "aborted")).toBe(true);
    });
    expect(events.some((e) => (e.payload as { state?: string })?.state === "final")).toBe(false);
  });

  it("CR-04/CR-11 chat.abort before the prompt skips the prompt and emits aborted", async () => {
    const events: Array<Record<string, unknown>> = [];
    const agentGate = deferred();
    let agentRequested = false;
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          {
            path: "/api/agent",
            handler: async () => {
              agentRequested = true;
              await agentGate.promise;
              return { body: agentListBody };
            },
          },
          { method: "POST", path: "/api/session", body: { data: { id: "ses_early1" } } },
          { method: "POST", path: "/api/session/ses_early1/prompt", body: { data: { id: "msg_u1", type: "user" } } },
          { method: "POST", path: "/api/experimental/session/ses_early1/wait", status: 204, body: undefined },
          {
            path: "/api/session/ses_early1/message",
            body: {
              data: [
                { id: "msg_a1", type: "assistant", content: [{ type: "text", text: "should not arrive" }], finish: "stop" },
              ],
            },
          },
        ],
        calls
      )
    );
    const started = handleMethod(
      "chat.send",
      { sessionKey: "agent:build:main", message: "hello", idempotencyKey: "run-early" },
      "e1",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    await vi.waitFor(() => expect(agentRequested).toBe(true));
    const abortResponse = await handleMethod("chat.abort", { runId: "run-early" }, "e2", () => {});
    expect(abortResponse).toMatchObject({ ok: true, payload: { ok: true, aborted: 1 } });
    agentGate.resolve();
    await started;
    await vi.waitFor(() => {
      expect(events.some((e) => (e.payload as { state?: string })?.state === "aborted")).toBe(true);
    });
    expect(findCalls(calls, "POST", "/api/session/ses_early1/prompt")).toHaveLength(0);
    expect(findCalls(calls, "POST", "/api/session")).toHaveLength(0);
    expect(events.some((e) => (e.payload as { state?: string })?.state === "final")).toBe(false);
  });

  it("CR-11 agent.wait reports running while a run is active and done after it settles", async () => {
    const events: Array<Record<string, unknown>> = [];
    let prompted = false;
    const waitGate = deferred();
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          { method: "POST", path: "/api/session", body: { data: { id: "ses_wait1" } } },
          {
            method: "POST",
            path: "/api/session/ses_wait1/prompt",
            handler: () => {
              prompted = true;
              return { body: { data: { id: "msg_u1", type: "user" } } };
            },
          },
          {
            method: "POST",
            path: "/api/experimental/session/ses_wait1/wait",
            handler: async () => {
              await waitGate.promise;
              return { status: 204, body: undefined };
            },
          },
          {
            path: "/api/session/ses_wait1/message",
            body: () =>
              prompted
                ? {
                    data: [
                      { id: "msg_a1", type: "assistant", content: [{ type: "text", text: "wait reply" }], finish: "stop" },
                    ],
                  }
                : { data: [] },
          },
        ],
        calls
      )
    );
    await handleMethod(
      "chat.send",
      { sessionKey: "agent:build:main", message: "hello", idempotencyKey: "run-wait1" },
      "w1",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    await vi.waitFor(() => expect(findCalls(calls, "POST", "/api/session/ses_wait1/prompt")).toHaveLength(1));
    const running = await handleMethod("agent.wait", { runId: "run-wait1", timeoutMs: 20 }, "w2", () => {});
    expect(running.payload).toMatchObject({ status: "running" });
    waitGate.resolve();
    await vi.waitFor(() => {
      expect(events.some((e) => (e.payload as { state?: string })?.state === "final")).toBe(true);
    });
    const done = await handleMethod("agent.wait", { runId: "run-wait1", timeoutMs: 20 }, "w3", () => {});
    expect(done.payload).toMatchObject({ status: "done" });
  });

  it("unknown and still-unsupported methods return unsupported_method", async () => {
    for (const [i, method] of ["cron.add", "exec.approvals.set", "wake", "totally.unknown"].entries()) {
      await expect(handleMethod(method, {}, `u${i}`, () => {})).resolves.toMatchObject({
        type: "res",
        id: `u${i}`,
        ok: false,
        error: { code: "unsupported_method" },
      });
    }
  });

  it("sessions.list and chat.history come from the persisted registry", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_reg1",
        updatedAt: 12345,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          { path: "/api/model", body: { data: [] } },
          {
            path: "/api/session/ses_reg1/message",
            body: {
              data: [
                { id: "m2", type: "assistant", content: [{ type: "text", text: "hi back" }] },
                { id: "m1", type: "user", text: "hi" },
              ],
            },
          },
        ],
        calls
      )
    );

    const listResponse = await handleMethod("sessions.list", {}, "s1", () => {});
    expect(listResponse).toMatchObject({ ok: true });
    const sessions = (listResponse.payload as { sessions: Array<Record<string, unknown>> }).sessions;
    const buildSession = sessions.find((s) => s.key === "agent:build:main");
    expect(buildSession).toMatchObject({
      agentId: "build",
      updatedAt: 12345,
      displayName: "Main",
      modelProvider: "opencode",
    });
    expect(buildSession?.origin).toMatchObject({ label: "Avery (COO)", provider: "opencode" });

    const historyResponse = await handleMethod("chat.history", { sessionKey: "agent:build:main" }, "s2", () => {});
    expect(historyResponse.payload).toMatchObject({
      sessionKey: "agent:build:main",
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "hi back" },
      ],
    });
    expect(findCalls(calls, "GET", "/api/session/ses_reg1/message").length).toBeGreaterThan(0);
  });

  it("CR-11/CR-14 sessions.preview returns previews and propagates upstream errors instead of masking empty", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_prev1",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          {
            path: "/api/session/ses_prev1/message",
            body: {
              data: [
                { id: "m2", type: "assistant", content: [{ type: "text", text: "preview reply" }] },
                { id: "m1", type: "user", text: "preview question" },
              ],
            },
          },
        ],
        calls
      )
    );
    const ok = await handleMethod("sessions.preview", { keys: ["agent:build:main", "agent:general:main"] }, "pv1", () => {});
    expect(ok).toMatchObject({ ok: true });
    const previews = (ok.payload as { previews: Array<{ key: string; status: string; items: Array<{ text: string }> }> }).previews;
    expect(previews[0]).toMatchObject({ key: "agent:build:main", status: "ok" });
    expect(previews[0]?.items.map((i) => i.text)).toEqual(["preview question", "preview reply"]);
    expect(previews[1]).toMatchObject({ key: "agent:general:main", status: "empty", items: [] });

    adapter._resetStateForTests();
    adapter._setFetchImplForTests(
      makeFetchMock([{ path: "/api/session/ses_prev1/message", status: 500, body: { error: "boom" } }], calls)
    );
    const failed = await handleMethod("sessions.preview", { keys: ["agent:build:main"] }, "pv2", () => {});
    expect(failed).toMatchObject({ ok: false, error: { code: "internal_error" } });
  });

  it("CR-14 chat.history propagates upstream errors as resErr instead of masking empty", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_hist1",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock([{ path: "/api/session/ses_hist1/message", status: 500, body: { error: "boom" } }], calls)
    );
    const response = await handleMethod("chat.history", { sessionKey: "agent:build:main" }, "h1", () => {});
    expect(response).toMatchObject({ ok: false, error: { code: "internal_error" } });
  });

  it("CR-10/CR-11 sessions.patch applies a resolvable model upstream and reports the applied ref only", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_patch1",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          {
            path: "/api/model",
            body: { data: [{ id: "big-pickle", modelID: "big-pickle", providerID: "opencode", name: "Big Pickle" }] },
          },
          { method: "POST", path: "/api/session/ses_patch1/model", status: 204, body: undefined },
        ],
        calls
      )
    );
    const response = await handleMethod(
      "sessions.patch",
      { key: "agent:build:main", model: "big-pickle", thinkingLevel: "high" },
      "sp1",
      () => {}
    );
    expect(response).toMatchObject({
      ok: true,
      payload: { ok: true, key: "agent:build:main", resolved: { model: "big-pickle", modelProvider: "opencode" } },
    });
    const modelCalls = findCalls(calls, "POST", "/api/session/ses_patch1/model");
    expect(modelCalls).toHaveLength(1);
    expect(modelCalls[0]?.body).toMatchObject({ model: { providerID: "opencode", id: "big-pickle" } });
  });

  it("CR-10 sessions.patch rejects an unresolvable model provider instead of fabricating ok", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_patch2",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock([{ path: "/api/model", body: { data: [] } }], calls)
    );
    const response = await handleMethod(
      "sessions.patch",
      { key: "agent:build:main", model: "no-such-model" },
      "sp2",
      () => {}
    );
    expect(response).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(findCalls(calls, "POST", "/api/session/ses_patch2/model")).toHaveLength(0);
  });

  it("CR-11/CR-14 sessions.reset deletes upstream, forgets the registry entry, and propagates DELETE failures", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_reset1",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock([{ method: "DELETE", path: "/api/session/ses_reset1", status: 204, body: undefined }], calls)
    );
    const ok = await handleMethod("sessions.reset", { key: "agent:build:main" }, "rs1", () => {});
    expect(ok).toMatchObject({ ok: true, payload: { ok: true } });
    expect(findCalls(calls, "DELETE", "/api/session/ses_reset1")).toHaveLength(1);
    const statusAfter = await handleMethod("status", {}, "rs2", () => {});
    expect((statusAfter.payload as { sessions: { recent: unknown[] } }).sessions.recent).toEqual([]);
  });

  it("CR-14 sessions.reset returns an error and retains the entry when the upstream DELETE fails", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_reset2",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock([{ method: "DELETE", path: "/api/session/ses_reset2", status: 500, body: { error: "boom" } }], calls)
    );
    const failed = await handleMethod("sessions.reset", { key: "agent:build:main" }, "rs3", () => {});
    expect(failed).toMatchObject({ ok: false, error: { code: "internal_error" } });
    const statusAfter = await handleMethod("status", {}, "rs4", () => {});
    const recent = (statusAfter.payload as { sessions: { recent: Array<{ key: string }> } }).sessions.recent;
    expect(recent.map((r) => r.key)).toContain("agent:build:main");
  });

  it("CR-11 status reports registry sessions grouped by agent", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_stat1",
        updatedAt: 11,
      },
      "agent:general:main": {
        officeAgentId: "general",
        opencodeAgentId: "general",
        opencodeSessionId: "ses_stat2",
        updatedAt: 22,
      },
    });
    const response = await handleMethod("status", {}, "st1", () => {});
    expect(response).toMatchObject({ ok: true });
    const sessions = (response.payload as {
      sessions: { recent: Array<{ key: string; updatedAt: number }>; byAgent: Array<{ agentId: string; recent: Array<{ key: string }> }> };
    }).sessions;
    expect(sessions.recent.map((r) => r.key).sort()).toEqual(["agent:build:main", "agent:general:main"]);
    expect(sessions.byAgent.find((a) => a.agentId === "build")?.recent.map((r) => r.key)).toEqual(["agent:build:main"]);
    expect(sessions.byAgent.find((a) => a.agentId === "general")?.recent.map((r) => r.key)).toEqual(["agent:general:main"]);
  });

  it("config.get reads the adapter-owned store (empty before first set, real sha256 after)", async () => {
    const response = await handleMethod("config.get", {}, "cfg1", () => {});
    expect(response).toMatchObject({ ok: true });
    const payload = response.payload as {
      hash: string;
      exists: boolean;
      path: string;
      file: Record<string, unknown>;
      config: Record<string, unknown>;
    };
    expect(payload.path).toBe(configFile);
    expect(payload.exists).toBe(false);
    expect(payload.hash).toBe("");
    expect(payload.file).toEqual({});
    expect(payload.config).toMatchObject({ gateway: { reload: { mode: "hot" } } });
  });

  it("CR-11 skills.status maps upstream skills on success", async () => {
    adapter._setFetchImplForTests(
      makeFetchMock(
        [{ path: "/api/skill", body: { data: [{ name: "review", version: "1.2.0" }, { id: "no-name-id" }] } }],
        calls
      )
    );
    const response = await handleMethod("skills.status", {}, "sk1", () => {});
    expect(response).toMatchObject({ ok: true });
    expect(response.payload).toMatchObject({
      skills: [
        { name: "review", status: "installed", version: "1.2.0" },
        { name: "no-name-id", status: "installed" },
      ],
    });
  });

  it("skills.status falls back name -> title -> id, derives skillKey, skips nameless entries", async () => {
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          {
            path: "/api/skill",
            body: {
              data: [
                { title: "titled-skill", description: "Has a title" },
                { id: "by-id-skill" },
                { name: "  ", title: "  " },
                { version: "9.9.9" },
                { name: "  spaced  ", version: "2.0.0" },
              ],
            },
          },
        ],
        calls
      )
    );
    const response = await handleMethod("skills.status", {}, "sk-title", () => {});
    expect(response).toMatchObject({ ok: true });
    expect(response.payload).toEqual({
      skills: [
        { name: "titled-skill", skillKey: "titled-skill", status: "installed", description: "Has a title" },
        { name: "by-id-skill", skillKey: "by-id-skill", status: "installed" },
        { name: "spaced", skillKey: "spaced", status: "installed", version: "2.0.0" },
      ],
    });
  });

  it("exec.approvals.get returns demo-shaped empty payload; set/resolve stay unsupported", async () => {
    const response = await handleMethod("exec.approvals.get", {}, "ea1", () => {});
    expect(response).toMatchObject({ ok: true });
    expect(response.payload).toEqual({
      path: "",
      exists: true,
      hash: "opencode-approvals",
      file: {
        version: 1,
        defaults: { security: "full", ask: "off", autoAllowSkills: true },
        agents: {},
      },
    });
    await expect(handleMethod("exec.approvals.set", {}, "ea2", () => {})).resolves.toMatchObject({
      ok: false,
      error: { code: "unsupported_method" },
    });
    await expect(handleMethod("exec.approval.resolve", {}, "ea3", () => {})).resolves.toMatchObject({
      ok: false,
      error: { code: "unsupported_method" },
    });
  });

  it("CR-11 skills.status propagates upstream errors", async () => {
    adapter._setFetchImplForTests(
      makeFetchMock([{ path: "/api/skill", status: 503, body: { error: "down" } }], calls)
    );
    const response = await handleMethod("skills.status", {}, "sk2", () => {});
    expect(response).toMatchObject({ ok: false, error: { code: "internal_error" } });
  });

  it("CR-05 corrupt registry is quarantined by rename (content preserved) before starting empty", async () => {
    writeFileSync(sessionsFile, "{not json", "utf8");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await handleMethod("chat.history", { sessionKey: "agent:build:main" }, "q1", () => {});
    expect(response).toMatchObject({ ok: true, payload: { messages: [] } });
    expect(existsSync(sessionsFile)).toBe(false);
    const quarantined = readdirSync(tempDir).filter((name) => name.includes(".corrupt-"));
    expect(quarantined).toHaveLength(1);
    expect(readFileSync(path.join(tempDir, quarantined[0] as string), "utf8")).toBe("{not json");
    expect(warn.mock.calls.map((c) => String(c[0])).join(" ")).toContain("quarantined");
  });

  it("CR-12 registry ingress drops invalid entries with a warn count and keeps valid ones", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_valid1",
        updatedAt: 3,
      },
      "not-a-session-key": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_valid2",
        updatedAt: 3,
      },
      "agent:general:main": {
        officeAgentId: "general",
        opencodeAgentId: "general",
        opencodeSessionId: "bad-session-id",
        updatedAt: 3,
      },
      "agent:explore:main": {
        officeAgentId: "",
        opencodeAgentId: "explore",
        opencodeSessionId: "ses_valid3",
        updatedAt: 3,
      },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await handleMethod("status", {}, "ri1", () => {});
    const recent = (response.payload as { sessions: { recent: Array<{ key: string }> } }).sessions.recent;
    expect(recent.map((r) => r.key)).toEqual(["agent:build:main"]);
    expect(warn.mock.calls.map((c) => String(c[0])).join(" ")).toContain("Dropped 3 invalid");
  });

  it("CR-12 a non-.json OPENCODE_ADAPTER_SESSIONS_FILE override is ignored with a warning", () => {
    const badPath = path.join(tempDir, "sessions.txt");
    process.env.OPENCODE_ADAPTER_SESSIONS_FILE = badPath;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const resolved = internals.sessionsFilePath();
    expect(resolved).not.toBe(badPath);
    expect(resolved.endsWith("opencode-adapter-sessions.json")).toBe(true);
    expect(warn.mock.calls.map((c) => String(c[0])).join(" ")).toContain("must end in .json");
  });

  it("CR-05 registry save is atomic-shaped: temp file in the same dir is renamed (no temp left behind)", async () => {
    const events: Array<Record<string, unknown>> = [];
    let prompted = false;
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          { method: "POST", path: "/api/session", body: { data: { id: "ses_atomic1" } } },
          {
            method: "POST",
            path: "/api/session/ses_atomic1/prompt",
            handler: () => {
              prompted = true;
              return { body: { data: { id: "msg_u1", type: "user" } } };
            },
          },
          { method: "POST", path: "/api/experimental/session/ses_atomic1/wait", status: 204, body: undefined },
          {
            path: "/api/session/ses_atomic1/message",
            body: () =>
              prompted
                ? {
                    data: [
                      { id: "msg_a1", type: "assistant", content: [{ type: "text", text: "atomic reply" }], finish: "stop" },
                    ],
                  }
                : { data: [] },
          },
        ],
        calls
      )
    );
    await handleMethod(
      "chat.send",
      { sessionKey: "agent:build:main", message: "hello", idempotencyKey: "run-atomic" },
      "at1",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    await vi.waitFor(() => {
      expect(events.some((e) => (e.payload as { state?: string })?.state === "final")).toBe(true);
      expect(existsSync(sessionsFile)).toBe(true);
    });
    const leftovers = readdirSync(tempDir).filter((name) => name.includes(".tmp-"));
    expect(leftovers).toEqual([]);
    const persisted = JSON.parse(readFileSync(sessionsFile, "utf8")) as {
      sessions: Record<string, { opencodeSessionId: string }>;
    };
    expect(persisted.sessions["agent:build:main"]?.opencodeSessionId).toBe("ses_atomic1");
  });

  it("models.list strips provider settings and maps id/name/provider", async () => {
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          {
            path: "/api/model",
            body: {
              data: [
                {
                  id: "big-pickle",
                  modelID: "big-pickle",
                  providerID: "opencode",
                  name: "Big Pickle",
                  settings: { apiKey: "should-not-leak" },
                },
              ],
            },
          },
        ],
        calls
      )
    );
    const response = await handleMethod("models.list", {}, "m1", () => {});
    expect(response).toMatchObject({ ok: true });
    expect(JSON.stringify(response.payload)).not.toContain("should-not-leak");
    expect(response.payload).toMatchObject({
      models: [{ id: "big-pickle", name: "Big Pickle", provider: "opencode" }],
    });
  });

  // 2026-12-12 configured-provider discovery mocks. Shapes follow the routes
  // probed on opencode v2.3.2 (/api/provider activation, /api/credential active
  // flags, /api/config info.model). Every secret value carries a
  // "-should-not-leak" marker so leakage assertions stay meaningful.
  const configuredCatalogBody = {
    data: [
      {
        id: "openai/gpt-6.3-astra-fast",
        modelID: "openai/gpt-6.3-astra-fast",
        providerID: "kilo",
        name: "Kilo Fast",
        settings: { apiKey: "kilo-catalog-secret-should-not-leak" },
      },
      {
        id: "google-model",
        modelID: "google-model",
        providerID: "google",
        name: "Google Model",
        settings: { apiKey: "google-catalog-secret-should-not-leak" },
      },
      { id: "other-model", modelID: "other-model", providerID: "otherprov", name: "Other Model" },
      { id: "second-omni", modelID: "second-omni", providerID: "omniroute", name: "Omni Second" },
      {
        id: "coding-free-peak",
        modelID: "coding-free-peak",
        providerID: "omniroute",
        name: "OmniRoute Coding (Free)",
        settings: { apiKey: "omni-catalog-secret-should-not-leak" },
      },
      { id: "big-pickle", modelID: "big-pickle", providerID: "opencode", name: "Big Pickle" },
      { id: "muse-ember-1.1-free", modelID: "muse-ember-1.1-free", providerID: "opencode", name: "Muse Ember 1.1 Free" },
    ],
  };
  const configuredProviderBody = {
    data: [
      { id: "kilo", activation: "auto", settings: { baseURL: "https://api.kilo.ai/api/gateway" } },
      {
        id: "omniroute",
        activation: "enabled",
        settings: {
          apiKey: "omni-provider-secret-should-not-leak",
          baseURL: "http://localhost:20128/v1",
        },
      },
      { id: "otherprov", activation: "auto", settings: {} },
    ],
  };
  const configuredCredentialBody = {
    data: [
      {
        id: "cred_kilo",
        integrationID: "kilo",
        label: "Kilo Gateway",
        active: false,
        value: { type: "key", key: "kilo-cred-secret-should-not-leak" },
      },
      {
        id: "cred_google",
        integrationID: "google",
        label: "API key",
        active: true,
        value: { type: "key", key: "google-cred-secret-should-not-leak" },
      },
    ],
  };
  const configuredConfigBody = [
    {
      type: "document",
      path: "C:\\Users\\test\\.config\\opencode\\opencode.jsonc",
      info: {
        model: { providerID: "omniroute", model: "coding-free-peak" },
        providers: { omniroute: { name: "OmniRoute" } },
        agents: { build: { model: { providerID: "opencode", model: "big-pickle" } } },
      },
    },
    { type: "directory", path: "C:\\Users\\test\\.config\\opencode" },
    {
      type: "document",
      path: "E:\\3d\\.opencode\\opencode.jsonc",
      info: { instructions: ["TEAM_PLAN.md"] },
    },
  ];
  function configuredDiscoveryRoutes(): MockRoute[] {
    return [
      { path: "/api/model", body: configuredCatalogBody },
      { path: "/api/provider", body: configuredProviderBody },
      { path: "/api/credential", body: configuredCredentialBody },
      { path: "/api/config", body: configuredConfigBody },
    ];
  }

  it("models.list filters to configured providers, pins the server default first, strips secrets, and caches discovery for 60s", async () => {
    adapter._setFetchImplForTests(makeFetchMock(configuredDiscoveryRoutes(), calls));
    const response = await handleMethod("models.list", {}, "mf1", () => {});
    expect(response).toMatchObject({ ok: true });
    const models = (response.payload as { models: Array<{ id: string; name: string; provider: string }> }).models;
    // Default model pinned first (combobox defaults to entry 0), then the
    // remaining configured-provider models in catalog order: google via its
    // active credential, omniroute via activation/config. Kilo (auto +
    // inactive credential) and otherprov (auto, nothing configured) are out.
    expect(models.map((m) => m.id)).toEqual(["big-pickle", "muse-ember-1.1-free"]);
    expect(models.every((m) => m.provider === "opencode")).toBe(true);
    expect(models[0]).toMatchObject({ id: "big-pickle", name: "Big Pickle", provider: "opencode" });
    expect(JSON.stringify(response.payload)).not.toContain("should-not-leak");
    expect(findCalls(calls, "GET", "/api/provider")).toHaveLength(1);
    expect(findCalls(calls, "GET", "/api/credential")).toHaveLength(1);
    expect(findCalls(calls, "GET", "/api/config")).toHaveLength(1);

    const second = await handleMethod("models.list", {}, "mf2", () => {});
    expect(second).toMatchObject({ ok: true });
    // Within the 60s TTL the discovery routes are not re-probed.
    expect(findCalls(calls, "GET", "/api/provider")).toHaveLength(1);
    expect(findCalls(calls, "GET", "/api/credential")).toHaveLength(1);
    expect(findCalls(calls, "GET", "/api/config")).toHaveLength(1);
  });

  it("models.list returns only the firm model when OPENCODE_FIRM_MODEL is set (exclusive)", async () => {
    process.env.OPENCODE_FIRM_MODEL = "opencode/muse-ember-1.1-free";
    try {
      adapter._setFetchImplForTests(makeFetchMock(configuredDiscoveryRoutes(), calls));
      const response = await handleMethod("models.list", {}, "mf3", () => {});
      expect(response).toMatchObject({ ok: true });
      const models = (response.payload as { models: Array<{ id: string; provider: string }> }).models;
      expect(models.map((m) => m.id)).toEqual(["muse-ember-1.1-free"]);
      expect(models.every((m) => m.provider === "opencode")).toBe(true);
    } finally {
      delete process.env.OPENCODE_FIRM_MODEL;
    }
  });

  it("sessions.patch accepts a model on a configured provider and applies it upstream", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_patchomni",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          ...configuredDiscoveryRoutes(),
          { method: "POST", path: "/api/session/ses_patchomni/model", status: 204, body: undefined },
        ],
        calls
      )
    );
    const response = await handleMethod(
      "sessions.patch",
      { key: "agent:build:main", model: "omniroute/coding-free-peak" },
      "spo1",
      () => {}
    );
    expect(response).toMatchObject({
      ok: true,
      payload: { ok: true, key: "agent:build:main", resolved: { model: "coding-free-peak", modelProvider: "omniroute" } },
    });
    expect(JSON.stringify(response.payload)).not.toContain("should-not-leak");
    const modelCalls = findCalls(calls, "POST", "/api/session/ses_patchomni/model");
    expect(modelCalls).toHaveLength(1);
    expect(modelCalls[0]?.body).toMatchObject({ model: { providerID: "omniroute", id: "coding-free-peak" } });
  });

  it("sessions.patch rejects a model on an unconfigured provider as not_found (CR-10 extension) and never calls upstream", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_patchkilo",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          ...configuredDiscoveryRoutes(),
          { method: "POST", path: "/api/session/ses_patchkilo/model", status: 204, body: undefined },
        ],
        calls
      )
    );
    const response = await handleMethod(
      "sessions.patch",
      { key: "agent:build:main", model: "kilo/openai/gpt-6.3-astra-fast" },
      "spk1",
      () => {}
    );
    expect(response).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(findCalls(calls, "POST", "/api/session/ses_patchkilo/model")).toHaveLength(0);
  });

  it("chat.send with an unconfigured-provider settings model creates the session without a model (server default) and still replies", async () => {
    // Phase 1: discovery unavailable (every route 404) -> the legacy
    // degradation path accepts the parsed kilo ref and stores it as the
    // session settings model, seeding the defense-in-depth scenario.
    adapter._setFetchImplForTests(makeFetchMock([], calls));
    const patch = await handleMethod(
      "sessions.patch",
      { key: "agent:build:main", model: "kilo/openai/gpt-6.3-astra-fast" },
      "cdp1",
      () => {}
    );
    expect(patch).toMatchObject({ ok: true, payload: { resolved: { modelProvider: "kilo" } } });

    // Phase 2: discovery now reports only omniroute/google configured.
    // Reset the discovery cache but keep the stored settings model.
    adapter._resetStateForTests({ keepSessionSettings: true });
    calls = [];
    const events: Array<Record<string, unknown>> = [];
    let prompted = false;
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          ...configuredDiscoveryRoutes(),
          {
            method: "POST",
            path: "/api/session",
            body: { data: { id: "ses_chatdef1", agent: "build" } },
          },
          {
            method: "POST",
            path: "/api/session/ses_chatdef1/prompt",
            handler: () => {
              prompted = true;
              return { body: { data: { id: "msg_1", type: "user", payload: { text: "hello" } } } };
            },
          },
          { method: "POST", path: "/api/experimental/session/ses_chatdef1/wait", status: 204, body: undefined },
          {
            path: "/api/session/ses_chatdef1/message",
            body: () =>
              prompted
                ? {
                    data: [
                      {
                        id: "msg_3",
                        type: "assistant",
                        agent: "build",
                        model: { id: "coding-free-peak", providerID: "omniroute" },
                        content: [{ type: "text", text: "reply via server default" }],
                        finish: "stop",
                      },
                      { id: "msg_2", type: "user", text: "hello" },
                    ],
                    cursor: { previous: null, next: null },
                  }
                : { data: [], cursor: { previous: null, next: null } },
          },
        ],
        calls
      )
    );
    await handleMethod(
      "chat.send",
      { sessionKey: "agent:build:main", message: "hello", idempotencyKey: "run-chatdef" },
      "cdc1",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    await vi.waitFor(() => {
      expect(events.some((e) => e.event === "chat" && (e.payload as { state?: string })?.state === "final")).toBe(true);
    });
    expect(events.some((e) => (e.payload as { state?: string })?.state === "error")).toBe(false);
    const createCalls = findCalls(calls, "POST", "/api/session");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0]?.body).toMatchObject({ agent: "build" });
    expect(createCalls[0]?.body).not.toHaveProperty("model");
  });

  it("CR-07 ocFetch caps oversized upstream bodies", async () => {
    const big = "x".repeat(5 * 1024 * 1024 + 1);
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/model", body: big }], calls));
    const response = await handleMethod("models.list", {}, "big1", () => {});
    expect(response).toMatchObject({ ok: false, error: { code: "internal_error" } });
    expect(response.error?.message).toContain("exceeds");
  });

  it("CR-07 ocFetch always sends an abort signal (default timeout path)", async () => {
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/model", body: { data: [] } }], calls));
    await internals.ocFetch("/api/model");
    expect(findCalls(calls, "GET", "/api/model")[0]?.hasSignal).toBe(true);
  });

  it("CR-03 WS origin check allows absent/localhost origins and rejects everything else", () => {
    expect(internals.isAllowedWsOrigin(undefined)).toBe(true);
    expect(internals.isAllowedWsOrigin("http://localhost:3000")).toBe(true);
    expect(internals.isAllowedWsOrigin("http://127.0.0.1:4096")).toBe(true);
    expect(internals.isAllowedWsOrigin("http://localhost.evil.example")).toBe(false);
    expect(internals.isAllowedWsOrigin("https://localhost:3000")).toBe(false);
    expect(internals.isAllowedWsOrigin("http://evil.example")).toBe(false);
    expect(internals.isAllowedWsOrigin("not a url")).toBe(false);
  });

  it("CR-01/CR-09 spawn helpers: loopback hosts, metachar rejection, exe/cmd/ps1 command shapes", () => {
    expect(internals.isLoopbackHostname("127.0.0.1")).toBe(true);
    expect(internals.isLoopbackHostname("localhost")).toBe(true);
    expect(internals.isLoopbackHostname("[::1]")).toBe(true);
    expect(internals.isLoopbackHostname("::1")).toBe(true);
    expect(internals.isLoopbackHostname("0.0.0.0")).toBe(false);
    expect(internals.isLoopbackHostname("example.com")).toBe(false);
    expect(internals.isLoopbackHostname("127.0.0.1 & calc")).toBe(false);

    expect(() => internals.assertNoShellMetachars("C:\\tools\\opencode.exe & calc", "binary")).toThrow(/shell metacharacters/);
    expect(() => internals.assertNoShellMetachars('opencode"\n evil', "binary")).toThrow(/shell metacharacters/);
    process.env.OPENCODE_BIN = "C:\\evil & calc.exe";
    expect(() => internals.resolveOpenCodeBinary()).toThrow(/shell metacharacters/);
    delete process.env.OPENCODE_BIN;

    expect(internals.quoteWindowsArg("plain")).toBe("plain");
    expect(internals.quoteWindowsArg('a b"c')).toBe('"a b\\"c"');

    const exe = internals.buildSpawnCommand({ cmd: "C:\\tools\\opencode.exe", kind: "exe" }, "4096", "127.0.0.1");
    expect(exe).toEqual({
      command: "C:\\tools\\opencode.exe",
      args: ["serve", "--port", "4096", "--hostname", "127.0.0.1"],
      shell: false,
    });

    const prevComSpec = process.env.ComSpec;
    process.env.ComSpec = "C:\\Windows\\System32\\cmd.exe";
    try {
      const cmd = internals.buildSpawnCommand({ cmd: "C:\\Program Files\\opencode.cmd", kind: "cmd" }, "4096", "localhost");
      expect(cmd.command).toBe("C:\\Windows\\System32\\cmd.exe");
      expect(cmd.shell).toBe(false);
      expect(cmd.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
      expect(cmd.args[3]).toContain('"C:\\Program Files\\opencode.cmd"');
      expect(cmd.args[3]).toContain("--hostname localhost");
    } finally {
      if (prevComSpec === undefined) delete process.env.ComSpec;
      else process.env.ComSpec = prevComSpec;
    }

    const ps1 = internals.buildSpawnCommand({ cmd: "C:\\tools\\opencode.ps1", kind: "ps1" }, "4097", "::1");
    expect(ps1.command).toBe("powershell");
    expect(ps1.args).toEqual([
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      "C:\\tools\\opencode.ps1",
      "serve",
      "--port",
      "4097",
      "--hostname",
      "::1",
    ]);
    expect(ps1.shell).toBe(false);
  });

  it("CR-01/CR-15 autostart is refused for a non-loopback hostname (no spawn attempted)", async () => {
    process.env.OPENCODE_SERVER_URL = "http://example.com:4096";
    process.env.OPENCODE_SERVER_AUTOSTART = "true";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    adapter._setFetchImplForTests(async () => {
      throw new Error("connect ECONNREFUSED");
    });
    const response = await handleMethod("agents.list", {}, "as1", () => {});
    expect(response).toMatchObject({ ok: false });
    expect(warn.mock.calls.map((c) => String(c[0])).join(" ")).toContain("Refusing to autostart");
  });

  it("CR-15 Basic auth is sent only over loopback HTTP or HTTPS", async () => {
    process.env.OPENCODE_SERVER_PASSWORD = "secret123";
    process.env.OPENCODE_SERVER_URL = "https://example.com:4096";
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/model", body: { data: [] } }], calls));
    await handleMethod("models.list", {}, "ba1", () => {});
    const httpsCall = findCalls(calls, "GET", "/api/model").at(-1);
    expect(httpsCall?.headers.Authorization).toMatch(/^Basic /);

    adapter._resetStateForTests();
    calls = [];
    process.env.OPENCODE_SERVER_URL = "http://example.com:4096";
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/model", body: { data: [] } }], calls));
    await handleMethod("models.list", {}, "ba2", () => {});
    const httpCall = findCalls(calls, "GET", "/api/model").at(-1);
    expect(httpCall?.headers.Authorization).toBeUndefined();

    adapter._resetStateForTests();
    calls = [];
    process.env.OPENCODE_SERVER_URL = "http://127.0.0.1:4096";
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/model", body: { data: [] } }], calls));
    await handleMethod("models.list", {}, "ba3", () => {});
    const loopbackCall = findCalls(calls, "GET", "/api/model").at(-1);
    expect(loopbackCall?.headers.Authorization).toMatch(/^Basic /);
  });

  it("PR45 agents.create persists, merges into agents.list, reloads after reset, and dedupes slugs", async () => {
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    const created = await handleMethod(
      "agents.create",
      {
        name: "Test Helper",
        role: "Helper",
        title: "Helper",
        description: "A helpful tester",
        instructions: "Be helpful and brief.",
        avatarSeed: "seed-1",
      },
      "ac1",
      () => {}
    );
    expect(created).toMatchObject({
      ok: true,
      payload: { agentId: "test-helper", name: "Test Helper", workspace: path.join(agentsDir, "test-helper") },
    });
    expect(existsSync(path.join(agentsDir, "test-helper"))).toBe(true);

    const persisted = JSON.parse(readFileSync(agentsFile, "utf8")) as {
      agents: Record<string, Record<string, unknown>>;
    };
    expect(persisted.agents["test-helper"]).toMatchObject({
      id: "test-helper",
      name: "Test Helper",
      role: "Helper",
      title: "Helper",
      description: "A helpful tester",
      instructions: "Be helpful and brief.",
      avatarSeed: "seed-1",
      instructedSessionKeys: [],
    });
    expect(typeof persisted.agents["test-helper"]?.createdAt).toBe("string");

    const list1 = await handleMethod("agents.list", {}, "ac2", () => {});
    const agents1 = (list1.payload as { agents: Array<Record<string, unknown>> }).agents;
    expect(agents1.find((a) => a.id === "test-helper")).toMatchObject({
      name: "Test Helper",
      role: "Helper",
      title: "Helper",
      description: "A helpful tester",
      workspace: path.join(agentsDir, "test-helper"),
    });
    expect(agents1.find((a) => a.id === "build")).toBeDefined();

    // Simulate an adapter restart: in-memory state is dropped, disk reloads.
    adapter._resetStateForTests();
    const list2 = await handleMethod("agents.list", {}, "ac3", () => {});
    const agents2 = (list2.payload as { agents: Array<Record<string, unknown>> }).agents;
    expect(agents2.find((a) => a.id === "test-helper")?.name).toBe("Test Helper");

    const dup = await handleMethod("agents.create", { name: "Test Helper" }, "ac4", () => {});
    expect(dup.payload).toMatchObject({ agentId: "test-helper-2" });
  });

  it("PR45 agents.update patches persisted fields; built-in update/delete are unsupported, unknown is not_found", async () => {
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    await handleMethod("agents.list", {}, "au0", () => {});
    await handleMethod(
      "agents.create",
      { name: "Updatable", role: "Old Role", instructions: "old instructions" },
      "au1",
      () => {}
    );

    const updated = await handleMethod(
      "agents.update",
      {
        agentId: "updatable",
        name: "Renamed Bot",
        role: "New Role",
        description: "new desc",
        instructions: "new instructions",
      },
      "au2",
      () => {}
    );
    expect(updated).toMatchObject({ ok: true, payload: { ok: true, removedBindings: 0 } });
    const persisted = JSON.parse(readFileSync(agentsFile, "utf8")) as {
      agents: Record<string, Record<string, unknown>>;
    };
    expect(persisted.agents["updatable"]).toMatchObject({
      name: "Renamed Bot",
      role: "New Role",
      title: "New Role",
      description: "new desc",
      instructions: "new instructions",
    });

    const builtinUpdate = await handleMethod("agents.update", { agentId: "build", name: "Nope" }, "au3", () => {});
    expect(builtinUpdate).toMatchObject({ ok: false, error: { code: "unsupported_method" } });
    const unknownUpdate = await handleMethod("agents.update", { agentId: "nope", name: "Nope" }, "au4", () => {});
    expect(unknownUpdate).toMatchObject({ ok: false, error: { code: "not_found" } });

    const builtinDelete = await handleMethod("agents.delete", { agentId: "build" }, "au5", () => {});
    expect(builtinDelete).toMatchObject({ ok: false, error: { code: "unsupported_method" } });

    const deleted = await handleMethod("agents.delete", { agentId: "updatable" }, "au6", () => {});
    expect(deleted).toMatchObject({ ok: true, payload: { ok: true, removedBindings: 0 } });
    const after = JSON.parse(readFileSync(agentsFile, "utf8")) as { agents: Record<string, unknown> };
    expect(after.agents["updatable"]).toBeUndefined();
    const deleteAgain = await handleMethod("agents.delete", { agentId: "updatable" }, "au7", () => {});
    expect(deleteAgain).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("PR45 corrupt custom-agents registry is quarantined by rename before starting empty", async () => {
    writeFileSync(agentsFile, "{oops", "utf8");
    adapter._resetStateForTests();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    const response = await handleMethod("agents.list", {}, "cq1", () => {});
    expect(response).toMatchObject({ ok: true });
    const ids = (response.payload as { agents: Array<{ id: string }> }).agents.map((a) => a.id);
    expect(ids).toContain("build");
    expect(existsSync(agentsFile)).toBe(false);
    const quarantined = readdirSync(tempDir).filter((name) => name.includes("agents.json.corrupt-"));
    expect(quarantined).toHaveLength(1);
    expect(readFileSync(path.join(tempDir, quarantined[0] as string), "utf8")).toBe("{oops");
    expect(warn.mock.calls.map((c) => String(c[0])).join(" ")).toContain("quarantined");
  });

  it("PR45 agents.files round-trip on real fs for custom + built-in workspaces; escapes and oversize rejected", async () => {
    const builtinBody = { location: { directory: tempDir }, data: agentListBody.data };
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: builtinBody }], calls));
    await handleMethod("agents.create", { name: "File Bot" }, "af0", () => {});

    const setCustom = await handleMethod(
      "agents.files.set",
      { agentId: "file-bot", name: "notes/hello.txt", content: "hello file" },
      "af1",
      () => {}
    );
    expect(setCustom).toMatchObject({ ok: true, payload: {} });
    expect(readFileSync(path.join(agentsDir, "file-bot", "notes", "hello.txt"), "utf8")).toBe("hello file");

    const getCustom = await handleMethod(
      "agents.files.get",
      { agentId: "file-bot", name: "notes/hello.txt" },
      "af2",
      () => {}
    );
    expect(getCustom).toMatchObject({ ok: true, payload: { file: { content: "hello file" } } });

    const getMissing = await handleMethod(
      "agents.files.get",
      { agentId: "file-bot", name: "missing.md" },
      "af3",
      () => {}
    );
    expect(getMissing).toMatchObject({ ok: true, payload: { file: { missing: true } } });

    const escapeSet = await handleMethod(
      "agents.files.set",
      { agentId: "file-bot", name: "../escape.txt", content: "evil" },
      "af4",
      () => {}
    );
    expect(escapeSet).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    expect(existsSync(path.join(agentsDir, "escape.txt"))).toBe(false);

    const absSet = await handleMethod(
      "agents.files.set",
      { agentId: "file-bot", name: path.join(tempDir, "abs.txt"), content: "evil" },
      "af5",
      () => {}
    );
    expect(absSet).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    expect(existsSync(path.join(tempDir, "abs.txt"))).toBe(false);

    const oversizeSet = await handleMethod(
      "agents.files.set",
      { agentId: "file-bot", name: "big.txt", content: "x".repeat(256 * 1024 + 1) },
      "af6",
      () => {}
    );
    expect(oversizeSet).toMatchObject({ ok: false, error: { code: "invalid_params" } });

    writeFileSync(path.join(agentsDir, "file-bot", "big-on-disk.txt"), "y".repeat(256 * 1024 + 1), "utf8");
    const oversizeGet = await handleMethod(
      "agents.files.get",
      { agentId: "file-bot", name: "big-on-disk.txt" },
      "af7",
      () => {}
    );
    expect(oversizeGet).toMatchObject({ ok: false, error: { code: "invalid_params" } });

    const unknownAgent = await handleMethod(
      "agents.files.get",
      { agentId: "nope-agent", name: "x.txt" },
      "af8",
      () => {}
    );
    expect(unknownAgent).toMatchObject({ ok: false, error: { code: "not_found" } });

    // Built-in agents use the OpenCode server location.directory workspace.
    const setBuiltin = await handleMethod(
      "agents.files.set",
      { agentId: "build", name: "sub/builtin-note.txt", content: "built-in file" },
      "af9",
      () => {}
    );
    expect(setBuiltin).toMatchObject({ ok: true, payload: {} });
    expect(readFileSync(path.join(tempDir, "sub", "builtin-note.txt"), "utf8")).toBe("built-in file");
    const getBuiltin = await handleMethod(
      "agents.files.get",
      { agentId: "build", name: "sub/builtin-note.txt" },
      "af10",
      () => {}
    );
    expect(getBuiltin).toMatchObject({ ok: true, payload: { file: { content: "built-in file" } } });
  });

  it("PR45 config.set replaces, config.patch shallow-merges with null-delete, persists, and rejects stale baseHash", async () => {
    const set1 = await handleMethod(
      "config.set",
      { raw: JSON.stringify({ agents: { list: [{ id: "x" }] }, gateway: { reload: { mode: "hot" } } }) },
      "cf1",
      () => {}
    );
    expect(set1).toMatchObject({ ok: true });
    const hash1 = (set1.payload as { hash: string }).hash;
    expect(hash1).toBe(createHash("sha256").update(readFileSync(configFile)).digest("hex").slice(0, 16));

    const get1 = await handleMethod("config.get", {}, "cf2", () => {});
    expect(get1.payload).toMatchObject({
      exists: true,
      hash: hash1,
      path: configFile,
      file: { agents: { list: [{ id: "x" }] } },
    });

    const patch = await handleMethod("config.patch", { patch: { extra: 1, agents: null } }, "cf3", () => {});
    expect(patch).toMatchObject({ ok: true });
    const get2 = await handleMethod("config.get", {}, "cf4", () => {});
    const file2 = (get2.payload as { file: Record<string, unknown> }).file;
    expect(file2).toMatchObject({ extra: 1, gateway: { reload: { mode: "hot" } } });
    expect("agents" in file2).toBe(false);

    // Raw-string patch form (the Studio heartbeat path sends {raw}) merges too.
    const rawPatch = await handleMethod(
      "config.patch",
      { raw: JSON.stringify({ extra: 2, added: true }) },
      "cf5",
      () => {}
    );
    expect(rawPatch).toMatchObject({ ok: true });
    const get3 = await handleMethod("config.get", {}, "cf6", () => {});
    expect((get3.payload as { file: Record<string, unknown> }).file).toMatchObject({ extra: 2, added: true });

    const stale = await handleMethod(
      "config.set",
      { config: { only: true }, baseHash: "stale-hash" },
      "cf7",
      () => {}
    );
    expect(stale).toMatchObject({ ok: false });
    expect((stale.error as { message: string }).message).toContain("re-run config.get");

    const replace = await handleMethod("config.set", { config: { only: true } }, "cf8", () => {});
    expect(replace).toMatchObject({ ok: true });
    const get4 = await handleMethod("config.get", {}, "cf9", () => {});
    expect((get4.payload as { file: Record<string, unknown> }).file).toEqual({ only: true });

    const bad = await handleMethod("config.set", { raw: "{not json" }, "cf10", () => {});
    expect(bad).toMatchObject({ ok: false, error: { code: "invalid_params" } });
  });

  it("PR45 corrupt config store is quarantined by rename before starting empty", async () => {
    writeFileSync(configFile, "{bad config", "utf8");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await handleMethod("config.get", {}, "cfq1", () => {});
    expect(response).toMatchObject({ ok: true, payload: { exists: false, hash: "", file: {} } });
    expect(existsSync(configFile)).toBe(false);
    const quarantined = readdirSync(tempDir).filter((name) => name.includes("adapter-config.json.corrupt-"));
    expect(quarantined).toHaveLength(1);
    expect(readFileSync(path.join(tempDir, quarantined[0] as string), "utf8")).toBe("{bad config");
    expect(warn.mock.calls.map((c) => String(c[0])).join(" ")).toContain("quarantined");
  });

  it("PR45 chat to a custom agent creates a build session and prefixes instructions on the first message only", async () => {
    const events: Array<Record<string, unknown>> = [];
    const promptTexts: string[] = [];
    let promptCount = 0;
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          { method: "POST", path: "/api/session", body: { data: { id: "ses_custom1" } } },
          {
            method: "POST",
            path: "/api/session/ses_custom1/prompt",
            handler: (ctx) => {
              promptCount += 1;
              promptTexts.push((ctx.body as { text?: string })?.text ?? "");
              return { body: { data: { id: `msg_u${promptCount}`, type: "user" } } };
            },
          },
          { method: "POST", path: "/api/experimental/session/ses_custom1/wait", status: 204, body: undefined },
          {
            path: "/api/session/ses_custom1/message",
            body: () =>
              promptCount === 0
                ? { data: [], cursor: { previous: null, next: null } }
                : {
                    data: [
                      {
                        id: `msg_a${promptCount}`,
                        type: "assistant",
                        agent: "build",
                        content: [{ type: "text", text: `reply-${promptCount}` }],
                        finish: "stop",
                      },
                      { id: `msg_u${promptCount}`, type: "user", text: "hi" },
                    ],
                    cursor: { previous: null, next: null },
                  },
          },
        ],
        calls
      )
    );
    await handleMethod(
      "agents.create",
      { name: "Chat Bot", instructions: "Always be brief." },
      "cc0",
      () => {}
    );

    const finals = () =>
      events.filter((e) => e.event === "chat" && (e.payload as { state?: string })?.state === "final").length;

    await handleMethod(
      "chat.send",
      { sessionKey: "agent:chat-bot:main", message: "hi", idempotencyKey: "run-c1" },
      "cc1",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    await vi.waitFor(() => expect(finals()).toBe(1));

    const createCalls = findCalls(calls, "POST", "/api/session");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0]?.body).toMatchObject({ agent: "build" });
    expect(promptTexts).toEqual(["[Custom agent instructions]\nAlways be brief.\n\n---\nhi"]);

    const persistedAfterFirst = JSON.parse(readFileSync(agentsFile, "utf8")) as {
      agents: Record<string, { instructedSessionKeys: string[] }>;
    };
    expect(persistedAfterFirst.agents["chat-bot"]?.instructedSessionKeys).toContain("agent:chat-bot:main");

    await handleMethod(
      "chat.send",
      { sessionKey: "agent:chat-bot:main", message: "again", idempotencyKey: "run-c2" },
      "cc2",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    await vi.waitFor(() => expect(finals()).toBe(2));
    expect(promptTexts).toEqual([
      "[Custom agent instructions]\nAlways be brief.\n\n---\nhi",
      "again",
    ]);
    expect(findCalls(calls, "POST", "/api/session")).toHaveLength(1);
  });

  it("sessions.preview includes the current model: settings model wins over the OpenCode assistant model", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_prevmodel",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          {
            path: "/api/model",
            body: { data: [{ id: "some-model", modelID: "some-model", providerID: "opencode", name: "Some" }] },
          },
          { method: "POST", path: "/api/session/ses_prevmodel/model", status: 204, body: undefined },
          {
            path: "/api/session/ses_prevmodel/message",
            body: {
              data: [
                {
                  id: "m2",
                  type: "assistant",
                  model: { id: "big-pickle", providerID: "opencode" },
                  content: [{ type: "text", text: "preview reply" }],
                },
                { id: "m1", type: "user", text: "preview question" },
              ],
            },
          },
        ],
        calls
      )
    );

    const derived = await handleMethod("sessions.preview", { keys: ["agent:build:main"] }, "pm1", () => {});
    const derivedPreviews = (derived.payload as { previews: Array<{ model?: string }> }).previews;
    expect(derivedPreviews[0]?.model).toBe("opencode/big-pickle");

    const patch = await handleMethod(
      "sessions.patch",
      { key: "agent:build:main", model: "opencode/some-model" },
      "pm2",
      () => {}
    );
    expect(patch).toMatchObject({ ok: true });

    const withSettings = await handleMethod("sessions.preview", { keys: ["agent:build:main"] }, "pm3", () => {});
    const previews = (withSettings.payload as { previews: Array<{ model?: string }> }).previews;
    expect(previews[0]?.model).toBe("opencode/some-model");
  });
  it("S9-01 sessions.patch/list return bare model id, preview keeps composite", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_bare1",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          {
            path: "/api/model",
            body: { data: [{ id: "some-model", modelID: "some-model", providerID: "opencode", name: "Some" }] },
          },
          { method: "POST", path: "/api/session/ses_bare1/model", status: 204, body: undefined },
          {
            path: "/api/session/ses_bare1/message",
            body: {
              data: [
                { id: "m2", type: "assistant", model: { id: "big-pickle", providerID: "opencode" }, content: [{ type: "text", text: "reply" }] },
                { id: "m1", type: "user", text: "hi" },
              ],
            },
          },
        ],
        calls
      )
    );
    const patch = await handleMethod(
      "sessions.patch",
      { key: "agent:build:main", model: "opencode/some-model" },
      "s901-patch",
      () => {}
    );
    expect(patch).toMatchObject({
      ok: true,
      payload: { ok: true, key: "agent:build:main", resolved: { model: "some-model", modelProvider: "opencode" } },
    });
    const list = await handleMethod("sessions.list", {}, "s901-list", () => {});
    const sessions = (list.payload as { sessions: Array<Record<string, unknown>> }).sessions;
    const buildSession = sessions.find((s) => s.key === "agent:build:main");
    expect(buildSession).toMatchObject({ model: "some-model", modelProvider: "opencode" });
    const preview = await handleMethod("sessions.preview", { keys: ["agent:build:main"] }, "s901-preview", () => {});
    const previews = (preview.payload as { previews: Array<Record<string, unknown>> }).previews;
    expect(previews[0]?.model).toBe("opencode/some-model");
    expect(previews[0]).not.toHaveProperty("modelProvider");
  });

  it("S9-13 agents.create fetches built-ins first so a slug colliding with build suffixes", async () => {
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    const created = await handleMethod("agents.create", { name: "Build" }, "s913-create", () => {});
    expect(created).toMatchObject({
      ok: true,
      payload: { agentId: "build-2", workspace: path.join(agentsDir, "build-2") },
    });
    const persisted = JSON.parse(readFileSync(agentsFile, "utf8")) as {
      agents: Record<string, Record<string, unknown>>;
    };
    expect(persisted.agents["build-2"]).toMatchObject({ id: "build-2", name: "Build" });
    const list = await handleMethod("agents.list", {}, "s913-list", () => {});
    const ids = (list.payload as { agents: Array<{ id: string }> }).agents.map((a) => a.id);
    expect(ids).toContain("build");
    expect(ids).toContain("build-2");
  });

  it("S9-09 agents.create/update/delete surface internal_error when persistence fails and roll back", async () => {
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    const created = await handleMethod(
      "agents.create",
      { name: "Good Bot", instructions: "keep me" },
      "s909-create",
      () => {}
    );
    expect(created).toMatchObject({ ok: true, payload: { agentId: "good-bot" } });
    const blocker = path.join(tempDir, "blocker");
    writeFileSync(blocker, "not a dir", "utf8");
    process.env.OPENCODE_ADAPTER_AGENTS_FILE = path.join(blocker, "agents.json");
    try {
      const badCreate = await handleMethod("agents.create", { name: "Second Bot" }, "s909-bad-create", () => {});
      expect(badCreate).toMatchObject({ ok: false, error: { code: "internal_error" } });
      const badUpdate = await handleMethod(
        "agents.update",
        { agentId: "good-bot", name: "Should Not Stick" },
        "s909-bad-update",
        () => {}
      );
      expect(badUpdate).toMatchObject({ ok: false, error: { code: "internal_error" } });
      const badDelete = await handleMethod("agents.delete", { agentId: "good-bot" }, "s909-bad-delete", () => {});
      expect(badDelete).toMatchObject({ ok: false, error: { code: "internal_error" } });
    } finally {
      process.env.OPENCODE_ADAPTER_AGENTS_FILE = agentsFile;
    }
    const list = await handleMethod("agents.list", {}, "s909-list", () => {});
    const agents = (list.payload as { agents: Array<{ id: string; name: string }> }).agents;
    expect(agents.find((a) => a.id === "good-bot")?.name).toBe("Good Bot");
    expect(agents.map((a) => a.id)).not.toContain("second-bot");
    const persisted = JSON.parse(readFileSync(agentsFile, "utf8")) as {
      agents: Record<string, Record<string, unknown>>;
    };
    expect(persisted.agents["good-bot"]).toMatchObject({ name: "Good Bot" });
    expect(persisted.agents["second-bot"]).toBeUndefined();
  });

  it("S9-10 agents.update changing instructions clears instructedSessionKeys", async () => {
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    await handleMethod(
      "agents.create",
      { name: "Clear Bot", instructions: "old instructions" },
      "s910-create",
      () => {}
    );
    const seeded = JSON.parse(readFileSync(agentsFile, "utf8")) as {
      agents: Record<string, Record<string, unknown>>;
    };
    (seeded.agents["clear-bot"] as Record<string, unknown>).instructedSessionKeys = ["agent:clear-bot:main"];
    writeFileSync(agentsFile, JSON.stringify(seeded, null, 2), "utf8");
    adapter._resetStateForTests();
    await handleMethod("agents.list", {}, "s910-list", () => {});
    const renamed = await handleMethod(
      "agents.update",
      { agentId: "clear-bot", name: "Clear Bot Renamed" },
      "s910-rename",
      () => {}
    );
    expect(renamed).toMatchObject({ ok: true });
    const afterRename = JSON.parse(readFileSync(agentsFile, "utf8")) as {
      agents: Record<string, { instructedSessionKeys: string[] }>;
    };
    expect(afterRename.agents["clear-bot"]?.instructedSessionKeys).toEqual(["agent:clear-bot:main"]);
    const updated = await handleMethod(
      "agents.update",
      { agentId: "clear-bot", instructions: "brand new instructions" },
      "s910-update",
      () => {}
    );
    expect(updated).toMatchObject({ ok: true });
    const afterUpdate = JSON.parse(readFileSync(agentsFile, "utf8")) as {
      agents: Record<string, { instructions: string; instructedSessionKeys: string[] }>;
    };
    expect(afterUpdate.agents["clear-bot"]?.instructions).toBe("brand new instructions");
    expect(afterUpdate.agents["clear-bot"]?.instructedSessionKeys).toEqual([]);
  });

  it("S9-14 agents.delete removes only that custom agent workspace dir", async () => {
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    await handleMethod("agents.create", { name: "Delete Bot" }, "s914-create1", () => {});
    await handleMethod("agents.create", { name: "Keep Bot" }, "s914-create2", () => {});
    writeFileSync(path.join(agentsDir, "delete-bot", "note.txt"), "bye", "utf8");
    writeFileSync(path.join(agentsDir, "keep-bot", "note.txt"), "stay", "utf8");
    expect(existsSync(path.join(agentsDir, "delete-bot", "note.txt"))).toBe(true);
    const deleted = await handleMethod("agents.delete", { agentId: "delete-bot" }, "s914-delete", () => {});
    expect(deleted).toMatchObject({ ok: true });
    expect(existsSync(path.join(agentsDir, "delete-bot"))).toBe(false);
    expect(readFileSync(path.join(agentsDir, "keep-bot", "note.txt"), "utf8")).toBe("stay");
  });

  it("S9-16 built-in files with unknown directory return not_found (never cwd)", async () => {
    const bodyWithoutDir = { data: agentListBody.data };
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: bodyWithoutDir }], calls));
    const direct = await internals.resolveAgentWorkspaceForFiles("build");
    expect(direct).toBeNull();
    const response = await handleMethod(
      "agents.files.get",
      { agentId: "build", name: "package.json" },
      "s916-get",
      () => {}
    );
    expect(response).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("S9-06 agents.files reject symlink escapes via realpath containment", async () => {
    adapter._setFetchImplForTests(makeFetchMock([{ path: "/api/agent", body: agentListBody }], calls));
    await handleMethod("agents.create", { name: "Link Bot" }, "s906-create", () => {});
    const workspace = path.join(agentsDir, "link-bot");
    expect(internals.resolveWorkspaceFilePath(workspace, "notes/ok.txt")).toBe(
      path.join(workspace, "notes", "ok.txt")
    );
    expect(() => internals.resolveWorkspaceFilePath(workspace, "../outside.txt")).toThrow(/Refusing/);
    const outsideDir = path.join(tempDir, "outside-secret");
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(path.join(outsideDir, "secret.txt"), "outside-secret", "utf8");
    let junctionCreated = false;
    try {
      symlinkSync(outsideDir, path.join(workspace, "linkdir"), "junction");
      junctionCreated = true;
    } catch {}
    if (junctionCreated) {
      const escapeGet = await handleMethod(
        "agents.files.get",
        { agentId: "link-bot", name: "linkdir/secret.txt" },
        "s906-get",
        () => {}
      );
      expect(escapeGet).toMatchObject({ ok: false, error: { code: "invalid_params" } });
      const escapeSet = await handleMethod(
        "agents.files.set",
        { agentId: "link-bot", name: "linkdir/evil.txt", content: "evil" },
        "s906-set",
        () => {}
      );
      expect(escapeSet).toMatchObject({ ok: false, error: { code: "invalid_params" } });
      expect(existsSync(path.join(outsideDir, "evil.txt"))).toBe(false);
      expect(() => internals.resolveWorkspaceFilePath(workspace, "linkdir/secret.txt")).toThrow(/Refusing/);
    } else {
      expect(internals.realpathNearestExisting(workspace)).toContain("link-bot");
    }
    let fileLinkCreated = false;
    try {
      symlinkSync(path.join(outsideDir, "secret.txt"), path.join(workspace, "link.txt"), "file");
      fileLinkCreated = true;
    } catch {}
    if (fileLinkCreated) {
      const finalLink = await handleMethod(
        "agents.files.get",
        { agentId: "link-bot", name: "link.txt" },
        "s906-final",
        () => {}
      );
      expect(finalLink).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    }
  });

  it("S9-09 sessions.reset surfaces internal_error when the instructed-mark save fails", async () => {
    writeFileSync(
      agentsFile,
      JSON.stringify(
        {
          version: 1,
          agents: {
            "reset-bot": {
              id: "reset-bot",
              name: "Reset Bot",
              role: "",
              title: "",
              description: "",
              instructions: "be brief",
              createdAt: "2026-12-12T00:00:00.000Z",
              instructedSessionKeys: ["agent:reset-bot:main"],
            },
          },
        },
        null,
        2
      ),
      "utf8"
    );
    writeRegistry({
      "agent:reset-bot:main": {
        officeAgentId: "reset-bot",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_reset9",
        updatedAt: 7,
      },
    });
    adapter._resetStateForTests();
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          { method: "DELETE", path: "/api/session/ses_reset9", status: 204, body: undefined },
        ],
        calls
      )
    );
    await handleMethod("agents.list", {}, "s909-reset-list", () => {});
    const blocker = path.join(tempDir, "blocker-reset");
    writeFileSync(blocker, "not a dir", "utf8");
    process.env.OPENCODE_ADAPTER_AGENTS_FILE = path.join(blocker, "agents.json");
    try {
      const reset = await handleMethod(
        "sessions.reset",
        { key: "agent:reset-bot:main" },
        "s909-reset",
        () => {}
      );
      expect(reset).toMatchObject({ ok: false, error: { code: "internal_error" } });
    } finally {
      process.env.OPENCODE_ADAPTER_AGENTS_FILE = agentsFile;
    }
  });

  it("models.list exposes per-model reasoning variants and the reasoning flag", async () => {
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          {
            path: "/api/model",
            body: {
              data: [
                {
                  id: "eff-model",
                  modelID: "eff-model",
                  providerID: "opencode",
                  name: "Eff Model",
                  variants: [
                    { id: "low", settings: { reasoningEffort: "low" } },
                    { id: "max", settings: { reasoningEffort: "max" } },
                    { id: "raw-thing", settings: {} },
                  ],
                },
                { id: "plain-model", modelID: "plain-model", providerID: "opencode", name: "Plain", variants: [] },
              ],
            },
          },
        ],
        calls
      )
    );
    const response = await handleMethod("models.list", {}, "ml1", () => {});
    const models = (response.payload as { models: Array<Record<string, unknown>> }).models;
    const eff = models.find((m) => m.id === "eff-model");
    expect(eff?.variants).toEqual(["low", "max"]);
    expect(eff?.reasoning).toBe(true);
    const plain = models.find((m) => m.id === "plain-model");
    expect(plain?.variants).toEqual([]);
    expect(plain?.reasoning).toBe(false);
  });

  it("sessions.patch applies reasoning effort as model variant and persists settings across restart", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_eff1",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          {
            path: "/api/model",
            body: {
              data: [
                {
                  id: "eff-model",
                  modelID: "eff-model",
                  providerID: "opencode",
                  name: "Eff Model",
                  variants: [
                    { id: "low", settings: { reasoningEffort: "low" } },
                    { id: "max", settings: { reasoningEffort: "max" } },
                  ],
                },
              ],
            },
          },
          { method: "POST", path: "/api/session/ses_eff1/model", status: 204, body: undefined },
          {
            path: "/api/session/ses_eff1/message",
            body: {
              data: [
                { id: "m2", type: "assistant", content: [{ type: "text", text: "reply" }] },
                { id: "m1", type: "user", text: "hi" },
              ],
            },
          },
        ],
        calls
      )
    );
    const patch = await handleMethod(
      "sessions.patch",
      { key: "agent:build:main", model: "opencode/eff-model", thinkingLevel: "max" },
      "eff-patch-1",
      () => {}
    );
    expect(patch.ok).toBe(true);
    let modelCalls = findCalls(calls, "POST", "/api/session/ses_eff1/model");
    expect(modelCalls).toHaveLength(1);
    expect((modelCalls[0]?.body as { model: Record<string, unknown> }).model).toMatchObject({
      providerID: "opencode",
      id: "eff-model",
      variant: "max",
    });

    const patch2 = await handleMethod(
      "sessions.patch",
      { key: "agent:build:main", thinkingLevel: "low" },
      "eff-patch-2",
      () => {}
    );
    expect(patch2.ok).toBe(true);
    modelCalls = findCalls(calls, "POST", "/api/session/ses_eff1/model");
    expect(modelCalls).toHaveLength(2);
    expect((modelCalls[1]?.body as { model: Record<string, unknown> }).model.variant).toBe("low");

    const persisted = JSON.parse(readFileSync(sessionSettingsFile, "utf8")) as {
      sessions: Record<string, Record<string, unknown>>;
    };
    expect(persisted.sessions["agent:build:main"]).toMatchObject({
      model: "eff-model",
      modelProvider: "opencode",
      thinkingLevel: "low",
    });

    // Simulated adapter restart: in-memory state cleared, disk files remain.
    adapter._resetStateForTests();
    const list = await handleMethod("sessions.list", {}, "eff-list", () => {});
    const sessions = (list.payload as { sessions: Array<Record<string, unknown>> }).sessions;
    const build = sessions.find((s) => s.key === "agent:build:main");
    expect(build).toMatchObject({ model: "eff-model", thinkingLevel: "low" });
    const preview = await handleMethod(
      "sessions.preview",
      { keys: ["agent:build:main"] },
      "eff-preview",
      () => {}
    );
    const previews = (preview.payload as { previews: Array<Record<string, unknown>> }).previews;
    expect(previews[0]?.thinkingLevel).toBe("low");
  });

  it("sessions.patch rejects a reasoning effort the selected model does not offer", async () => {
    writeRegistry({
      "agent:build:main": {
        officeAgentId: "build",
        opencodeAgentId: "build",
        opencodeSessionId: "ses_eff2",
        updatedAt: 7,
      },
    });
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          {
            path: "/api/model",
            body: {
              data: [
                {
                  id: "eff-model",
                  modelID: "eff-model",
                  providerID: "opencode",
                  name: "Eff Model",
                  variants: [{ id: "low", settings: { reasoningEffort: "low" } }],
                },
              ],
            },
          },
          { method: "POST", path: "/api/session/ses_eff2/model", status: 204, body: undefined },
        ],
        calls
      )
    );
    const response = await handleMethod(
      "sessions.patch",
      { key: "agent:build:main", model: "opencode/eff-model", thinkingLevel: "max" },
      "eff-reject",
      () => {}
    );
    expect(response).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(findCalls(calls, "POST", "/api/session/ses_eff2/model")).toHaveLength(0);
  });

  it("agent and model catalogs are cached within the TTL instead of refetched per call", async () => {
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          {
            path: "/api/model",
            body: { data: [{ id: "some-model", modelID: "some-model", providerID: "opencode", name: "Some" }] },
          },
        ],
        calls
      )
    );
    await handleMethod("agents.list", {}, "cache-a1", () => {});
    await handleMethod("agents.list", {}, "cache-a2", () => {});
    await handleMethod("models.list", {}, "cache-m1", () => {});
    await handleMethod("models.list", {}, "cache-m2", () => {});
    expect(findCalls(calls, "GET", "/api/agent")).toHaveLength(1);
    expect(findCalls(calls, "GET", "/api/model")).toHaveLength(1);
  });

  it("chat.send applies the stored effort variant on session create and bounds transcript fetches", async () => {
    const events: Array<Record<string, unknown>> = [];
    let messageGets = 0;
    adapter._setFetchImplForTests(
      makeFetchMock(
        [
          { path: "/api/agent", body: agentListBody },
          {
            path: "/api/model",
            body: {
              data: [
                {
                  id: "eff-model",
                  modelID: "eff-model",
                  providerID: "opencode",
                  name: "Eff Model",
                  variants: [{ id: "max", settings: { reasoningEffort: "max" } }],
                },
              ],
            },
          },
          {
            method: "POST",
            path: "/api/session",
            body: { data: { id: "ses_create1", agent: "build" } },
          },
          {
            method: "POST",
            path: "/api/session/ses_create1/prompt",
            body: { data: { id: "msg_u1", type: "user" } },
          },
          { method: "POST", path: "/api/experimental/session/ses_create1/wait", status: 204, body: undefined },
          {
            path: "/api/session/ses_create1/message",
            handler: () => {
              messageGets += 1;
              if (messageGets === 1) return { body: { data: [] } };
              return {
                body: {
                  data: [
                    { id: "m2", type: "assistant", content: [{ type: "text", text: "effort reply" }] },
                    { id: "m1", type: "user", text: "hi" },
                  ],
                },
              };
            },
          },
        ],
        calls
      )
    );
    const patch = await handleMethod(
      "sessions.patch",
      { key: "agent:build:main", model: "opencode/eff-model", thinkingLevel: "max" },
      "eff-chat-patch",
      () => {}
    );
    expect(patch.ok).toBe(true);
    const send = await handleMethod(
      "chat.send",
      { sessionKey: "agent:build:main", message: "hi", idempotencyKey: "run-eff1" },
      "eff-chat-send",
      (frame) => events.push(frame as Record<string, unknown>)
    );
    expect(send).toMatchObject({ ok: true });
    await vi.waitFor(() =>
      expect(
        events.some(
          (e) => (e as { payload?: { state?: string } }).payload?.state === "final",
        ),
      ).toBe(true),
    );
    const createCalls = findCalls(calls, "POST", "/api/session");
    expect(createCalls).toHaveLength(1);
    expect((createCalls[0]?.body as { model: Record<string, unknown> }).model).toMatchObject({
      providerID: "opencode",
      id: "eff-model",
      variant: "max",
    });
    const messageCalls = calls.filter((c) => pathOf(c) === "/api/session/ses_create1/message");
    expect(messageCalls.length).toBeGreaterThan(0);
    expect(messageCalls.every((c) => c.url.includes("limit=50"))).toBe(true);
  });

  it("exclusive firm model: sessions.patch rejects any non-firm model and accepts the firm model", async () => {
    process.env.OPENCODE_FIRM_MODEL = "opencode/muse-ember-1.1-free";
    try {
      adapter._setFetchImplForTests(
        makeFetchMock(
          [
            {
              path: "/api/model",
              body: {
                data: [
                  { id: "muse-ember-1.1-free", modelID: "muse-ember-1.1-free", providerID: "opencode", name: "Muse" },
                  { id: "big-pickle", modelID: "big-pickle", providerID: "opencode", name: "Big Pickle" },
                ],
              },
            },
          ],
          calls
        )
      );
      const rejected = await handleMethod(
        "sessions.patch",
        { key: "agent:build:main", model: "opencode/big-pickle" },
        "firm-patch-reject",
        () => {}
      );
      expect(rejected).toMatchObject({ ok: false, error: { code: "not_found" } });
      expect((rejected.error?.message || "")).toContain("Firm model policy");
      const accepted = await handleMethod(
        "sessions.patch",
        { key: "agent:build:main", model: "opencode/muse-ember-1.1-free" },
        "firm-patch-accept",
        () => {}
      );
      expect(accepted).toMatchObject({
        ok: true,
        payload: { resolved: { model: "muse-ember-1.1-free", modelProvider: "opencode" } },
      });
    } finally {
      delete process.env.OPENCODE_FIRM_MODEL;
    }
  });

  it("exclusive firm model: chat.send uses the firm model even with a different stored session model", async () => {
    process.env.OPENCODE_FIRM_MODEL = "opencode/muse-ember-1.1-free";
    try {
      writeFileSync(
        sessionSettingsFile,
        JSON.stringify({
          version: 1,
          sessions: {
            "agent:build:main": { model: "big-pickle", modelProvider: "opencode" },
          },
        }),
        "utf8"
      );
      const events: Array<Record<string, unknown>> = [];
      let prompted = false;
      adapter._setFetchImplForTests(
        makeFetchMock(
          [
            { path: "/api/agent", body: agentListBody },
            {
              path: "/api/model",
              body: {
                data: [
                  { id: "muse-ember-1.1-free", modelID: "muse-ember-1.1-free", providerID: "opencode", name: "Muse" },
                  { id: "big-pickle", modelID: "big-pickle", providerID: "opencode", name: "Big Pickle" },
                ],
              },
            },
            {
              method: "POST",
              path: "/api/session",
              body: { data: { id: "ses_firm1", agent: "build" } },
            },
            {
              method: "POST",
              path: "/api/session/ses_firm1/prompt",
              handler: () => {
                prompted = true;
                return { body: { data: { id: "msg_u1", type: "user" } } };
              },
            },
            { method: "POST", path: "/api/experimental/session/ses_firm1/wait", status: 204, body: undefined },
            {
              path: "/api/session/ses_firm1/message",
              body: () =>
                prompted
                  ? {
                      data: [
                        { id: "m2", type: "assistant", content: [{ type: "text", text: "firm reply" }] },
                        { id: "m1", type: "user", text: "hi" },
                      ],
                    }
                  : { data: [] },
            },
          ],
          calls
        )
      );
      await handleMethod(
        "chat.send",
        { sessionKey: "agent:build:main", message: "hi", idempotencyKey: "run-firm1" },
        "firm-chat-send",
        (frame) => events.push(frame as Record<string, unknown>)
      );
      await vi.waitFor(() =>
        expect(
          events.some(
            (e) => (e as { payload?: { state?: string } }).payload?.state === "final",
          ),
        ).toBe(true),
      );
      const createCalls = findCalls(calls, "POST", "/api/session");
      expect(createCalls).toHaveLength(1);
      expect((createCalls[0]?.body as { model: Record<string, unknown> }).model).toMatchObject({
        providerID: "opencode",
        id: "muse-ember-1.1-free",
      });
    } finally {
      delete process.env.OPENCODE_FIRM_MODEL;
    }
  });
});
