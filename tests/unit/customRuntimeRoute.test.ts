// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

describe("/api/runtime/custom route", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("blocks custom runtime proxying in production when no allowlist is configured", async () => {
    Object.assign(process.env, { NODE_ENV: "production" });
    delete process.env.CUSTOM_RUNTIME_ALLOWLIST;
    delete process.env.UPSTREAM_ALLOWLIST;
    delete process.env.CUSTOM_RUNTIME_ALLOW_OPEN;
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const { POST } = await import("@/app/api/runtime/custom/route");
    const response = await POST(
      new Request("http://localhost/api/runtime/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runtimeUrl: "http://127.0.0.1:7770",
          pathname: "/health",
          method: "GET",
        }),
      })
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: "runtimeUrl is not in the allowed hosts list. No allowlist is configured: set CUSTOM_RUNTIME_ALLOWLIST, or set CUSTOM_RUNTIME_ALLOW_OPEN=1 in development to allow any host.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows only listed hosts when a custom runtime allowlist is configured", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    const { POST } = await import("@/app/api/runtime/custom/route");
    const response = await POST(
      new Request("http://localhost/api/runtime/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runtimeUrl: "http://127.0.0.1:7770",
          pathname: "/health",
          method: "GET",
        }),
      })
    );

    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:7770/health",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("returns 400 for malformed JSON request bodies", async () => {
    Object.assign(process.env, { NODE_ENV: "production" });

    const { POST } = await import("@/app/api/runtime/custom/route");
    const response = await POST(
      new Request("http://localhost/api/runtime/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad json",
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Invalid JSON request body.",
    });
  });

  const postCustomRuntime = async (body: unknown) => {
    const { POST } = await import("@/app/api/runtime/custom/route");
    return POST(
      new Request("http://localhost/api/runtime/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    );
  };

  const mockUpstreamOk = () =>
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

  it("matches host:port allowlist entries against the runtime port", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = mockUpstreamOk();

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });

    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:7770/health",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("rejects runtime URLs whose port does not match a host:port allowlist entry", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:9999",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "runtimeUrl is not in the allowed hosts list.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("matches host:port allowlist entries against the default port", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:80",
    });
    const fetchSpy = mockUpstreamOk();

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1",
      pathname: "/health",
      method: "GET",
    });

    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1/health",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("resolves pathname against a runtime base URL path prefix", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = mockUpstreamOk();

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770/api",
      pathname: "/health",
      method: "GET",
    });

    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:7770/api/health",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("rejects protocol-relative, traversing, backslash, and absolute pathnames", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const invalidPathnames = [
      "//evil.example/health",
      "http://evil.example/health",
      "https://evil.example/health",
      "../secret",
      "/../secret",
      "/foo/../secret",
      "/%2e%2e/secret",
      "\\evil.example\\health",
      "/foo\\..\\secret",
    ];

    for (const pathname of invalidPathnames) {
      const response = await postCustomRuntime({
        runtimeUrl: "http://127.0.0.1:7770",
        pathname,
        method: "GET",
      });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        error: "pathname is invalid.",
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects over-long runtimeUrl and pathname values", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const longPathnameResponse = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: `/${"a".repeat(2049)}`,
      method: "GET",
    });
    expect(longPathnameResponse.status).toBe(400);
    await expect(longPathnameResponse.json()).resolves.toMatchObject({
      error: "pathname is too long.",
    });

    const longRuntimeUrlResponse = await postCustomRuntime({
      runtimeUrl: `http://127.0.0.1:7770/${"a".repeat(2048)}`,
      pathname: "/health",
      method: "GET",
    });
    expect(longRuntimeUrlResponse.status).toBe(400);
    await expect(longRuntimeUrlResponse.json()).resolves.toMatchObject({
      error: "runtimeUrl is too long.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns 502 for upstream redirects without following them or passing Location/body through (CR2-02)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("redirecting", {
        status: 302,
        headers: {
          "Content-Type": "text/plain",
          Location: "http://169.254.169.254/latest/meta-data/",
        },
      })
    );

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });

    expect(response.status).toBe(502);
    expect(response.headers.get("location")).toBeNull();
    await expect(response.json()).resolves.toMatchObject({
      error:
        "Custom runtime redirected upstream; redirects are not followed.",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:7770/health",
      expect.objectContaining({ method: "GET", redirect: "manual" })
    );
  });

  it("returns 400 (not 502) for malformed runtimeUrl values (CR-22)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    delete process.env.CUSTOM_RUNTIME_ALLOW_OPEN;
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    for (const runtimeUrl of ["not a url", "://missing-scheme", "http://"]) {
      const response = await postCustomRuntime({
        runtimeUrl,
        pathname: "/health",
        method: "GET",
      });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        error: "runtimeUrl is invalid.",
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects credentials embedded in runtimeUrl (CR-06)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    for (const runtimeUrl of [
      "http://user:pass@127.0.0.1:7770",
      "http://user@127.0.0.1:7770",
    ]) {
      const response = await postCustomRuntime({
        runtimeUrl,
        pathname: "/health",
        method: "GET",
      });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        error: "runtimeUrl is invalid.",
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("binds bare-host allowlist entries to the scheme default port only (CR-02)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "runtimeUrl is not in the allowed hosts list.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows bare-host allowlist entries on the default port (CR-02)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1",
    });
    const fetchSpy = mockUpstreamOk();

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1",
      pathname: "/health",
      method: "GET",
    });
    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1/health",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("fails closed (403) with an empty allowlist outside production (CR-03)", async () => {
    Object.assign(process.env, { NODE_ENV: "development" });
    delete process.env.CUSTOM_RUNTIME_ALLOWLIST;
    delete process.env.UPSTREAM_ALLOWLIST;
    delete process.env.CUSTOM_RUNTIME_ALLOW_OPEN;
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: "runtimeUrl is not in the allowed hosts list. No allowlist is configured: set CUSTOM_RUNTIME_ALLOWLIST, or set CUSTOM_RUNTIME_ALLOW_OPEN=1 in development to allow any host.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("opens an empty allowlist only with explicit CUSTOM_RUNTIME_ALLOW_OPEN=1 (CR-03)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "development",
      CUSTOM_RUNTIME_ALLOW_OPEN: "1",
    });
    delete process.env.CUSTOM_RUNTIME_ALLOWLIST;
    delete process.env.UPSTREAM_ALLOWLIST;
    const fetchSpy = mockUpstreamOk();

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });
    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:7770/health",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("keeps production denied with an empty allowlist even with the open opt-in (CR-03)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOW_OPEN: "1",
    });
    delete process.env.CUSTOM_RUNTIME_ALLOWLIST;
    delete process.env.UPSTREAM_ALLOWLIST;
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });
    expect(response.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("converts ws runtimeUrl to http on the default port 80 (CR-06)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:80",
    });
    const fetchSpy = mockUpstreamOk();

    const response = await postCustomRuntime({
      runtimeUrl: "ws://127.0.0.1",
      pathname: "/health",
      method: "GET",
    });
    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://127.0.0.1/health",
      expect.objectContaining({
        method: "GET",
        signal: expect.any(AbortSignal),
      })
    );
  });

  it("converts wss runtimeUrl to https on the default port 443 (CR-06)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:443",
    });
    const fetchSpy = mockUpstreamOk();

    const response = await postCustomRuntime({
      runtimeUrl: "wss://127.0.0.1",
      pathname: "/health",
      method: "GET",
    });
    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://127.0.0.1/health",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("matches bracketed IPv6 host:port allowlist entries (CR-06)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "[::1]:7770",
    });
    const fetchSpy = mockUpstreamOk();

    const response = await postCustomRuntime({
      runtimeUrl: "http://[::1]:7770",
      pathname: "/health",
      method: "GET",
    });
    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://[::1]:7770/health",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("rejects IPv6 runtime URLs whose port does not match the allowlist (CR-06)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "[::1]:9999",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await postCustomRuntime({
      runtimeUrl: "http://[::1]:7770",
      pathname: "/health",
      method: "GET",
    });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "runtimeUrl is not in the allowed hosts list.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects uppercase percent-encoded traversal in pathname (CR-06)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/%2E%2E/secret",
      method: "GET",
    });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "pathname is invalid.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects double-encoded traversal in pathname (CR-06)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    for (const pathname of [
      "/%252e%252e/secret",
      "/%252E%252E%252Fsecret",
    ]) {
      const response = await postCustomRuntime({
        runtimeUrl: "http://127.0.0.1:7770",
        pathname,
        method: "GET",
      });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        error: "pathname is invalid.",
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects raw and percent-encoded control characters in pathname (CR-05/CR-06)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    for (const pathname of [
      "/health%09",
      "/health%0a",
      "/hea%00lth",
      "/hea\tlth",
      "/hea\nlth",
      "/health%2509",
    ]) {
      const response = await postCustomRuntime({
        runtimeUrl: "http://127.0.0.1:7770",
        pathname,
        method: "GET",
      });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        error: "pathname is invalid.",
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects sibling-prefix escapes from a base path (CR-05/CR-06)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    for (const pathname of [
      "/../api-evil/secret",
      "/%2e%2e/api-evil/secret",
      "/%252e%252e/api-evil/secret",
    ]) {
      const response = await postCustomRuntime({
        runtimeUrl: "http://127.0.0.1:7770/api",
        pathname,
        method: "GET",
      });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        error: "pathname is invalid.",
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects serialized request bodies over 1MB with 413 without fetching (CR-04)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "POST",
      body: { data: "x".repeat(1024 * 1024 + 1) },
    });
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      error: "Request body is too large.",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects upstream responses over 5MB without returning the oversize body (CR-04)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("x".repeat(5 * 1024 * 1024 + 1), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });
    expect(response.status).toBe(502);
    const payload = await response.json();
    expect(payload).toMatchObject({
      error: "Custom runtime response is too large.",
    });
    expect(JSON.stringify(payload).length).toBeLessThan(1000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("bounds streaming upstream responses over 5MiB, cancels the reader, and does not forward the body", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const chunk = new TextEncoder().encode("x".repeat(3 * 1024 * 1024));
    const cancel = vi.fn(async () => undefined);
    const read = vi
      .fn()
      .mockResolvedValueOnce({ done: false, value: chunk })
      .mockResolvedValueOnce({ done: false, value: chunk })
      .mockResolvedValueOnce({ done: true, value: undefined });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      status: 200,
      headers: new Headers({ "Content-Type": "application/json" }),
      body: { getReader: () => ({ read, cancel }) },
    } as unknown as Response);

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });

    expect(response.status).toBe(502);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({
      error: "Custom runtime response is too large.",
    });
    expect(text).not.toContain("x".repeat(100));
    expect(text.length).toBeLessThan(1000);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("passes streaming upstream responses under the cap through byte-for-byte", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const payload = JSON.stringify({ ok: true, text: "héllo→streaming" });
    const bytes = new TextEncoder().encode(payload);
    const firstChunk = bytes.slice(0, 11);
    const secondChunk = bytes.slice(11);
    const cancel = vi.fn(async () => undefined);
    const read = vi
      .fn()
      .mockResolvedValueOnce({ done: false, value: firstChunk })
      .mockResolvedValueOnce({ done: false, value: secondChunk })
      .mockResolvedValueOnce({ done: true, value: undefined });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      status: 200,
      headers: new Headers({ "Content-Type": "application/json" }),
      body: { getReader: () => ({ read, cancel }) },
    } as unknown as Response);

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    const responseBytes = new Uint8Array(await response.arrayBuffer());
    expect(responseBytes).toEqual(bytes);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("rejects a present upstream body without getReader instead of buffering it (CR2-10)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(8));
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      status: 200,
      type: "basic",
      headers: new Headers({ "Content-Type": "application/json" }),
      body: {},
      arrayBuffer,
    } as unknown as Response);

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({
      error: "Custom runtime response is too large.",
    });
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it("keeps the empty-200 path for a null upstream body (CR2-10)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      status: 200,
      type: "basic",
      headers: new Headers({ "Content-Type": "application/json" }),
      body: null,
      arrayBuffer: vi.fn(async () => new ArrayBuffer(8)),
    } as unknown as Response);

    const response = await postCustomRuntime({
      runtimeUrl: "http://127.0.0.1:7770",
      pathname: "/health",
      method: "GET",
    });

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("");
  });

  it("rejects oversize content-length before reading the body (CR2-04)", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      CUSTOM_RUNTIME_ALLOWLIST: "127.0.0.1:7770",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(8));
    const { POST } = await import("@/app/api/runtime/custom/route");
    const response = await POST({
      headers: new Headers({
        "Content-Type": "application/json",
        "content-length": String(1024 * 1024 + 1),
      }),
      arrayBuffer,
      signal: new AbortController().signal,
    } as unknown as Request);

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      error: "Request body is too large.",
    });
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
