// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { requestCustomRuntime } from "@/lib/runtime/custom/http";

describe("custom runtime client http (CR2-02)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fetches with redirect manual and returns JSON on success", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    await expect(
      requestCustomRuntime({
        runtimeUrl: "http://127.0.0.1:7770",
        pathname: "/health",
      })
    ).resolves.toMatchObject({ ok: true });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/runtime/custom",
      expect.objectContaining({ redirect: "manual" })
    );
  });

  it("treats a 302 response as an error and does not follow it", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("redirecting", {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data/" },
      })
    );

    await expect(
      requestCustomRuntime({
        runtimeUrl: "http://127.0.0.1:7770",
        pathname: "/health",
      })
    ).rejects.toThrow(
      "Custom runtime redirected upstream; redirects are not followed."
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/runtime/custom",
      expect.objectContaining({ redirect: "manual" })
    );
  });

  it("treats an opaqueredirect response as an error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 0,
      type: "opaqueredirect",
      headers: new Headers({ "Content-Type": "application/json" }),
      text: async () => "",
      json: async () => ({}),
    } as unknown as Response);

    await expect(
      requestCustomRuntime({
        runtimeUrl: "http://127.0.0.1:7770",
        pathname: "/health",
      })
    ).rejects.toThrow(
      "Custom runtime redirected upstream; redirects are not followed."
    );
  });

  it("keeps existing error handling for non-redirect failures", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("upstream boom", { status: 500 })
    );

    await expect(
      requestCustomRuntime({
        runtimeUrl: "http://127.0.0.1:7770",
        pathname: "/health",
      })
    ).rejects.toThrow("upstream boom");
  });
});
