// @vitest-environment node

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Importing the adapter module must not start a server (require.main guard):
// if it did, this test process would bind the adapter port and hang.
const adapter = await import("../../server/hermes-gateway-adapter.js");
const { handleMethod, startAdapter } = adapter;

describe("hermes-gateway-adapter", () => {
  it("exports handleMethod and startAdapter without starting a server on import", () => {
    expect(typeof handleMethod).toBe("function");
    expect(typeof startAdapter).toBe("function");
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
      "config.set",
      "config.patch",
      "exec.approvals.set",
      "exec.approval.resolve",
      "cron.run",
    ]) {
      await expect(
        handleMethod(method, {}, `stub-${method}`, () => {})
      ).resolves.toMatchObject({
        type: "res",
        id: `stub-${method}`,
        ok: false,
        error: { code: "unsupported_method" },
      });
    }
  });

  it("still serves implemented reads (CR2-21)", async () => {
    await expect(handleMethod("config.get", {}, "read-1", () => {})).resolves.toMatchObject({
      ok: true,
    });
    await expect(handleMethod("exec.approvals.get", {}, "read-2", () => {})).resolves.toMatchObject({
      ok: true,
    });
    await expect(handleMethod("skills.status", {}, "read-3", () => {})).resolves.toMatchObject({
      ok: true,
    });
  });

  it("handles a known hello-advertised method without unsupported_method", async () => {
    // "agents.list" is advertised in the connect/hello features.methods list
    // and needs no network access, so it is safe to call defensively here.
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
});