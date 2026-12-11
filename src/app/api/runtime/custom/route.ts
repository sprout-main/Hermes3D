import { NextResponse } from "next/server";

export const runtime = "nodejs";

type CustomRuntimeRequestBody = {
  runtimeUrl?: string;
  pathname?: string;
  method?: string;
  body?: unknown;
};

const MAX_RUNTIME_URL_LENGTH = 2048;
const MAX_PATHNAME_LENGTH = 2048;
const MAX_REQUEST_BODY_BYTES = 1024 * 1024;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 30_000;
const EMPTY_ALLOWLIST_ERROR =
  "runtimeUrl is not in the allowed hosts list. No allowlist is configured: set CUSTOM_RUNTIME_ALLOWLIST, or set CUSTOM_RUNTIME_ALLOW_OPEN=1 in development to allow any host.";
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;

const hasControlChars = (value: string): boolean =>
  CONTROL_CHAR_PATTERN.test(value);

const getRawAllowlist = (): string =>
  (
    process.env.CUSTOM_RUNTIME_ALLOWLIST ||
    process.env.UPSTREAM_ALLOWLIST ||
    ""
  ).trim();

// An empty allowlist is fail-closed. The only opt-in is the explicit
// CUSTOM_RUNTIME_ALLOW_OPEN=1, and it never opens production: production
// requires a configured allowlist and stays denied otherwise (CR-03).
const isEmptyAllowlistOpen = (): boolean =>
  !getRawAllowlist() &&
  process.env.NODE_ENV !== "production" &&
  process.env.CUSTOM_RUNTIME_ALLOW_OPEN === "1";

const isRuntimeUrlAllowed = (runtimeUrl: string): boolean => {
  const rawAllowlist = getRawAllowlist();
  if (!rawAllowlist) {
    return isEmptyAllowlistOpen();
  }
  try {
    const parsed = new URL(runtimeUrl);
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const defaultPort = parsed.protocol === "https:" ? "443" : "80";
    const effectivePort = parsed.port || defaultPort;
    const allowed = rawAllowlist
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);
    return allowed.some((entry) => {
      // Entries are "host:port" or a bare "host". A bare host binds to the
      // scheme default port only (80 for http/ws, 443 for https/wss) in every
      // environment (CR-02): the legacy any-port behaviour is removed, so
      // non-default ports must be listed explicitly as "host:port".
      // Bracketed IPv6 entries keep their brackets ("[::1]" / "[::1]:7770").
      let entryHost = entry;
      let entryPort: string | null = null;
      if (entry.startsWith("[")) {
        const closeIndex = entry.indexOf("]");
        if (closeIndex === -1) return false;
        entryHost = entry.slice(0, closeIndex + 1);
        const rest = entry.slice(closeIndex + 1);
        if (rest) {
          if (!rest.startsWith(":")) return false;
          entryPort = rest.slice(1);
        }
      } else if (entry.includes(":")) {
        const separatorIndex = entry.lastIndexOf(":");
        const maybePort = entry.slice(separatorIndex + 1);
        if (!/^\d+$/.test(maybePort) || entry.slice(0, separatorIndex).includes(":")) {
          return false;
        }
        entryHost = entry.slice(0, separatorIndex);
        entryPort = maybePort;
      }
      entryHost = entryHost.replace(/^\[|\]$/g, "");
      if (entryHost !== hostname) return false;
      return entryPort === null
        ? effectivePort === defaultPort
        : Number(entryPort) === Number(effectivePort);
    });
  } catch {
    return false;
  }
};

const normalizeRuntimeUrl = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error("runtimeUrl is required.");
  }
  if (trimmed.length > MAX_RUNTIME_URL_LENGTH) {
    throw new Error("runtimeUrl is too long.");
  }
  if (hasControlChars(trimmed)) {
    throw new Error("runtimeUrl is invalid.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("runtimeUrl is invalid.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("runtimeUrl is invalid.");
  }
  if (parsed.protocol === "ws:") {
    parsed.protocol = "http:";
  } else if (parsed.protocol === "wss:") {
    parsed.protocol = "https:";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("runtimeUrl must use http, https, ws, or wss.");
  }
  const normalized = parsed.toString().replace(/\/$/, "");
  if (!isRuntimeUrlAllowed(normalized)) {
    throw new Error("runtimeUrl is not in the allowed hosts list.");
  }
  return normalized;
};

const PATHNAME_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;

const normalizePathname = (value: unknown): string => {
  if (typeof value !== "string") {
    throw new Error("pathname is required.");
  }
  // Reject raw control chars (tab/newline/etc.) before trimming can hide them (CR-05).
  if (hasControlChars(value)) {
    throw new Error("pathname is invalid.");
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error("pathname is required.");
  }
  if (trimmed.length > MAX_PATHNAME_LENGTH) {
    throw new Error("pathname is too long.");
  }
  if (trimmed.includes("\\") || PATHNAME_SCHEME_PATTERN.test(trimmed)) {
    throw new Error("pathname is invalid.");
  }
  // Decode repeatedly so double-encoded traversal/control chars are caught
  // (CR-05/CR-06): "%252e%252e" -> "%2e%2e" -> "..", "%2509" -> tab.
  let decoded = trimmed;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      throw new Error("pathname is invalid.");
    }
    if (hasControlChars(next)) {
      throw new Error("pathname is invalid.");
    }
    if (next === decoded) break;
    decoded = next;
  }
  if (hasControlChars(decoded)) {
    throw new Error("pathname is invalid.");
  }
  if (decoded.includes("\\") || PATHNAME_SCHEME_PATTERN.test(decoded)) {
    throw new Error("pathname is invalid.");
  }
  // Only the path portion (before "?" or "#") can traverse or change origin.
  const pathPortion = decoded.split(/[?#]/, 1)[0];
  if (
    pathPortion.includes("//") ||
    pathPortion.split("/").some((segment) => segment === "..")
  ) {
    throw new Error("pathname is invalid.");
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
};

const resolveRuntimeTargetUrl = (runtimeUrl: string, pathname: string): string => {
  const baseUrl = new URL(runtimeUrl);
  const basePath = baseUrl.pathname;
  baseUrl.search = "";
  baseUrl.hash = "";
  if (!baseUrl.pathname.endsWith("/")) {
    baseUrl.pathname += "/";
  }
  const resolved = new URL(pathname.slice(1), baseUrl);
  if (resolved.origin !== baseUrl.origin) {
    throw new Error("pathname is invalid.");
  }
  if (basePath !== "/" && basePath !== "") {
    // Segment-boundary check (CR-05): "/api" must not admit the sibling
    // "/api-evil/..."; resolved must equal the base or sit beneath it.
    const normalizedBasePath = basePath.endsWith("/")
      ? basePath.slice(0, -1)
      : basePath;
    if (
      normalizedBasePath &&
      normalizedBasePath !== "/" &&
      resolved.pathname !== normalizedBasePath &&
      !resolved.pathname.startsWith(`${normalizedBasePath}/`)
    ) {
      throw new Error("pathname is invalid.");
    }
  }
  return resolved.toString();
};

const normalizeMethod = (value: unknown): "GET" | "POST" => {
  if (typeof value !== "string") return "GET";
  const upper = value.trim().toUpperCase();
  if (upper === "POST") return "POST";
  return "GET";
};

export async function POST(request: Request) {
  // Read the raw body first (CR2-04): reject oversize payloads before JSON
  // parsing so a huge body is never parsed. The content-length precheck runs
  // before reading at all; the byteLength check covers bodies with no (or a
  // lying) content-length. The serialized-body cap below stays as a second belt.
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BODY_BYTES) {
    return NextResponse.json(
      { error: "Request body is too large." },
      { status: 413 }
    );
  }
  const rawBody = await request.arrayBuffer();
  if (rawBody.byteLength > MAX_REQUEST_BODY_BYTES) {
    return NextResponse.json(
      { error: "Request body is too large." },
      { status: 413 }
    );
  }
  let payload: CustomRuntimeRequestBody;
  try {
    payload = JSON.parse(
      new TextDecoder().decode(rawBody)
    ) as CustomRuntimeRequestBody;
  } catch (error) {
    console.error("[runtime/custom] Invalid JSON request body.", error);
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  // Manual AbortController + 30s timeout combined with the request signal
  // (CR2-03): works on Node 20+ without AbortSignal.any/timeout. The timer
  // and listener are cleaned up in the finally below.
  const upstreamController = new AbortController();
  const abortUpstream = () => upstreamController.abort();
  if (request.signal?.aborted) {
    upstreamController.abort();
  } else {
    request.signal?.addEventListener("abort", abortUpstream, { once: true });
  }
  const upstreamTimeout = setTimeout(
    () => upstreamController.abort(),
    UPSTREAM_TIMEOUT_MS
  );

  try {
    const method = normalizeMethod(payload.method);
    const serializedBody =
      method === "POST" ? JSON.stringify(payload.body ?? {}) : undefined;
    if (
      serializedBody !== undefined &&
      Buffer.byteLength(serializedBody, "utf8") > MAX_REQUEST_BODY_BYTES
    ) {
      return NextResponse.json(
        { error: "Request body is too large." },
        { status: 413 }
      );
    }
    const runtimeUrl = normalizeRuntimeUrl(payload.runtimeUrl ?? "");
    const pathname = normalizePathname(payload.pathname);
    // Propagate the browser abort signal so that cancelling the client-side fetch
    // (e.g. hitting Stop) also cancels the upstream runtime request.
    const response = await fetch(resolveRuntimeTargetUrl(runtimeUrl, pathname), {
      method,
      headers: {
        Accept: "application/json",
        ...(method === "POST" ? { "Content-Type": "application/json" } : null),
      },
      body: serializedBody,
      cache: "no-store",
      // Never follow redirects server-side: an allowlisted runtime must not be
      // able to bounce this proxy to an unvalidated internal/metadata origin.
      // 3xx responses become a 502 below; no Location/body is passed through.
      redirect: "manual",
      signal: upstreamController.signal,
    });
    if (
      response.type === "opaqueredirect" ||
      (response.status >= 300 && response.status < 400)
    ) {
      return NextResponse.json(
        {
          error:
            "Custom runtime redirected upstream; redirects are not followed.",
        },
        { status: 502 }
      );
    }
    // Bounded streaming when the upstream body supports getReader: read
    // chunks and stop as soon as the running total would exceed the cap, so
    // an oversize body is never fully buffered (memory stays within the cap
    // plus at most one chunk). A present body without getReader is rejected
    // below instead of being buffered whole via arrayBuffer() (CR2-10).
    let responseBuffer: ArrayBuffer;
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      let exceeded = false;
      let readResult = await reader.read();
      while (!readResult.done) {
        const rawChunk: unknown = readResult.value;
        const chunk =
          typeof rawChunk === "string"
            ? new TextEncoder().encode(rawChunk)
            : rawChunk instanceof Uint8Array
              ? rawChunk
              : new Uint8Array(rawChunk as ArrayBuffer);
        if (totalBytes + chunk.byteLength > MAX_RESPONSE_BYTES) {
          exceeded = true;
          await Promise.resolve()
            .then(() => reader.cancel?.())
            .catch(() => undefined);
          break;
        }
        totalBytes += chunk.byteLength;
        chunks.push(chunk);
        readResult = await reader.read();
      }
      if (exceeded) {
        return NextResponse.json(
          { error: "Custom runtime response is too large." },
          { status: 502 }
        );
      }
      const combined = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }
      responseBuffer = combined.buffer as ArrayBuffer;
    } else if (response.body) {
      // Body present but no getReader (CR2-10): never buffer it whole.
      return NextResponse.json(
        { error: "Custom runtime response is too large." },
        { status: 502 }
      );
    } else {
      // Body null: empty response path.
      responseBuffer = new ArrayBuffer(0);
    }
    const text = new TextDecoder().decode(responseBuffer);
    return new NextResponse(text, {
      status: response.status,
      headers: {
        "Content-Type": response.headers.get("content-type") ?? "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Custom runtime proxy failed.";
    const isAllowlistError =
      message === "runtimeUrl is not in the allowed hosts list.";
    const status = isAllowlistError
      ? // Empty, unconfigured allowlist fails closed with 403 (CR-03); a
        // configured allowlist that merely does not match stays 400.
        getRawAllowlist()
        ? 400
        : 403
      : message === "Request body is too large."
        ? 413
        : message === "runtimeUrl is required." ||
            message === "runtimeUrl is too long." ||
            message === "runtimeUrl is invalid." ||
            message === "pathname is required." ||
            message === "pathname is too long." ||
            message === "pathname is invalid." ||
            message === "runtimeUrl must use http, https, ws, or wss."
          ? 400
          : 502;
    console.error("[runtime/custom] Proxy request failed.", error);
    return NextResponse.json(
      {
        error:
          status === 403
            ? EMPTY_ALLOWLIST_ERROR
            : status < 500
              ? message
              : "Custom runtime proxy failed.",
      },
      { status }
    );
  } finally {
    clearTimeout(upstreamTimeout);
    request.signal?.removeEventListener("abort", abortUpstream);
  }
}
