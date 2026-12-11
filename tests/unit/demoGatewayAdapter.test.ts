import { describe, expect, it } from "vitest";

const { handleMethod } = await import("../../server/demo-gateway-adapter.js");

describe("demo-gateway-adapter", () => {
  it("rejects_unsupported_cron_mutations", async () => {
    await expect(handleMethod("cron.add", {}, "1", () => {})).resolves.toMatchObject({
      type: "res",
      id: "1",
      ok: false,
      error: {
        code: "unsupported_method",
      },
    });

    await expect(handleMethod("cron.run", {}, "2", () => {})).resolves.toMatchObject({
      type: "res",
      id: "2",
      ok: false,
      error: {
        code: "unsupported_method",
      },
    });

    await expect(handleMethod("cron.remove", {}, "3", () => {})).resolves.toMatchObject({
      type: "res",
      id: "3",
      ok: false,
      error: {
        code: "unsupported_method",
      },
    });
  });

  it("rejects_fake_success_mutating_stubs_with_unsupported_method (CR2-21)", async () => {
    let seq = 10;
    for (const method of [
      "config.set",
      "config.patch",
      "exec.approvals.set",
      "exec.approval.resolve",
    ]) {
      seq += 1;
      await expect(handleMethod(method, {}, String(seq), () => {})).resolves.toMatchObject({
        type: "res",
        id: String(seq),
        ok: false,
        error: { code: "unsupported_method" },
      });
    }
  });

  it("still_serves_implemented_reads (CR2-21)", async () => {
    await expect(handleMethod("config.get", {}, "20", () => {})).resolves.toMatchObject({
      ok: true,
    });
    await expect(handleMethod("skills.status", {}, "21", () => {})).resolves.toMatchObject({
      ok: true,
    });
    await expect(handleMethod("exec.approvals.get", {}, "22", () => {})).resolves.toMatchObject({
      ok: true,
    });
  });

  it("handles_a_known_method_without_unsupported_method", async () => {
    const response = await handleMethod("agents.list", {}, "5", () => {});
    expect(response).toMatchObject({ type: "res", id: "5", ok: true });
    expect(
      (response as { error?: { code?: string } }).error?.code
    ).not.toBe("unsupported_method");
  });

  it("rejects_unknown_methods_with_unsupported_method", async () => {
    await expect(
      handleMethod("no.such.method", {}, "4", () => {})
    ).resolves.toMatchObject({
      type: "res",
      id: "4",
      ok: false,
      error: {
        code: "unsupported_method",
      },
    });
  });
});
