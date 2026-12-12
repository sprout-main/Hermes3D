"use strict";

/**
 * OpenCode Gateway Adapter — translates the Hermes3D WS gateway protocol
 * to the OpenCode v2 server HTTP API. Mirrors server/demo-gateway-adapter.js
 * structure (resOk/resErr, handleMethod(method, params, id, sendEvent),
 * hello-ok connect reply, chat delta/final/aborted/error events).
 *
 * Probed empirically 2026-12-12 against a throwaway `opencode serve
 * --port 4097 --hostname 127.0.0.1` (opencode v2.3.2, cwd E:/3d, clean XDG
 * dirs + OPENCODE_SERVER_PASSWORD=probe4097 on the throwaway instance only):
 *
 *   GET  /api/info                            200 {version,pid,hostname,urls,paths,capabilities}
 *                                               (health probe; GET /api/health is 404)
 *   GET  /api/agent                           200 {location:{directory},data:[{id,name,mode,hidden,description,...}]}
 *                                               includes hidden compaction/title/summary and plan
 *   POST /api/session {agent?,title?,model?}  200 {data:{id:"ses_...",agent?,model?:{id,providerID,variant},location,time}}
 *                                               model is a Model.Ref {providerID,id}
 *   GET  /api/session                         200 {data:[sessions],cursor}
 *   GET  /api/session/:id                     200 {data:{...}} | 404 SessionNotFoundError
 *   POST /api/session/:id/prompt {text,...}   200 {data:{id:"msg_...",type:"user",payload:{text}}} (async: queued only)
 *   POST /api/experimental/session/:id/wait   204 (blocks until the agent stops running)
 *   GET  /api/session/:id/message             200 {data:[messages newest-first],cursor}
 *                                               user {text}, assistant {agent,model:{id,providerID},content:[parts],finish,error?}
 *   POST /api/session/:id/interrupt {}        200 {interrupted:boolean} (no /abort route: probed 404)
 *   POST /api/session/:id/model {model:{providerID,id}} 204 (bare ref without "model" key: 400)
 *   DELETE /api/session/:id                   204
 *   GET  /api/model                           200 {location,data:[{id,modelID,providerID,name,type,...settings}]}
 *                                               (settings may contain apiKey values: never forwarded; entries carry no
 *                                               default/isDefault/featured flag: probed zero true on opencode v2.3.2)
 *   GET  /api/provider                        200 {location,data:[{id,integrationID?,name,activation,package,settings,headers?}]}
 *                                               activation "enabled" = explicitly enabled (a config providers entry or a
 *                                               built-in with an injected key); "auto" = catalog provider, usable only
 *                                               with an active credential (below). settings may contain apiKey: never forwarded.
 *   GET  /api/credential                      200 {data:[{id,integrationID,label,active,value:{type:"key",key,metadata?}}]}
 *                                               active === true marks a connected/authenticated integration (its id is a
 *                                               configured provider id). Credential values are secrets: never forwarded/logged.
 *   GET  /api/integration                     200 {location,data:[{id,name,methods,connections}]} auth-method catalog;
 *                                               loads asynchronously after boot (can be empty initially): not used for filtering.
 *   GET  /api/config                          200 [{type:"document"|"directory",path,info?}] (array root, NOT {data})
 *                                               info.model is the server default model, normalized by the server to
 *                                               {providerID,model} (the config-file string "provider/model" is also handled);
 *                                               info.providers keys and info.agents.*.model mark configured providers.
 *                                               info may contain provider apiKey values: never forwarded.
 *   GET  /api/config/providers | /api/providers/auth | /api/auth | /api/providers   404 (probed: do not exist)
 *   POST /api/session (no model passed)       200 {data:{id,...}} with NO model field (probed {} and {agent}):
 *                                               the default model is never taken from the session-create response.
 *   GET  /api/skill                           200 {location,data:[...]}
 *   GET  /api/event                           200 text/event-stream {id,type:"session.*",data:{...}}
 *                                               (v1 adapter does not translate SSE; see chat.send sync-then-emit)
 *   non-/api paths                            200 text/html SPA fallback (not API routes)
 *
 * models.list filtering (2026-12-12): the /api/model catalog is forwarded only
 * for providers configured on THIS instance: activation "enabled", a non-empty
 * provider settings.apiKey, an active /api/credential, a config providers key,
 * an agent-configured model provider, or the server default model's provider
 * (only provider ids are retained in memory; secret values are never read out,
 * logged, or forwarded). The server default model (/api/config info.model) is
 * pinned first because the Studio combobox defaults to the first entry. When
 * no configured provider is discoverable but a default model is, only the
 * default model's provider is offered; when neither is discoverable the full
 * catalog is returned (older-server degradation). Discovery is cached
 * in-memory for 60s (single-flight). resolveModelRef applies the same set: an
 * unconfigured provider resolves to null, so chat.send silently uses the server
 * default while sessions.patch keeps the CR-10 not_found for an explicitly
 * requested unresolvable model. Exclusive firm model (2026-12-12,
 * supersedes pin-first/explicit-wins): when a firm model is configured
 * (OPENCODE_FIRM_MODEL or gateway.firmModel) and present in the catalog,
 * models.list returns only it, every chat.send uses it, and
 * sessions.patch rejects any other model with not_found.
 *
 * Auth: when the server has a password configured (OPENCODE_SERVER_PASSWORD
 * or OPENCODE_PASSWORD env), every /api route requires HTTP Basic auth with
 * username "opencode" and that password (401 {"_tag":"UnauthorizedError"}).
 * This adapter sends that header only when a password env is set, the
 * password is never logged, and the header is sent only over loopback HTTP
 * or any HTTPS URL (never over plain HTTP to a non-loopback host). The
 * probed desktop server on :28894 was not called.
 *
 * Security boundaries (CR-01/03/08/15):
 * - WebSocket: verifyClient rejects any request whose Origin header is
 *   present and is not http://localhost:* or http://127.0.0.1:* (absent
 *   Origin is allowed for non-browser Node clients). hello-ok still
 *   advertises auth role "operator" with scopes ["operator.admin"] —
 *   that privilege is therefore granted on localhost trust only: do not
 *   expose this adapter beyond loopback clients you trust.
 * - Autostart: `opencode serve` is spawned only when OPENCODE_SERVER_URL
 *   hostname is loopback (127.0.0.1, localhost, or ::1 with brackets
 *   stripped); a non-loopback hostname refuses autostart. Binary paths
 *   containing shell metacharacters (& | < > ^ % " or newlines) are
 *   rejected. .exe/plain binaries spawn with shell:false; .cmd/.bat
 *   spawn via ComSpec with a quoted fixed command line; a .ps1 shim
 *   spawns via powershell -File. The URL hostname is never concatenated
 *   unescaped into a shell string (validated loopback + quoted arg).
 * - Session registry: writes are atomic (temp file in the same directory
 *   + renameSync). A corrupt registry file is quarantined by rename to
 *   <file>.corrupt-<timestamp> before starting empty — the sole copy is
 *   never silently overwritten.
 *
 * Environment:
 *   OPENCODE_ADAPTER_PORT        WS listen port (default 18789)
 *   OPENCODE_SERVER_URL          OpenCode server base URL (default http://127.0.0.1:4096)
 *   OPENCODE_SERVER_AUTOSTART    spawn `opencode serve` when unreachable (default true)
 *   OPENCODE_BIN                 explicit opencode binary path (optional)
 *   OPENCODE_SERVER_PASSWORD     Basic-auth password for the OpenCode server (optional)
 *   OPENCODE_PASSWORD            alias of the above (optional)
 *   OPENCODE_ADAPTER_SESSIONS_FILE  session registry path override (default ~/.hermes/opencode-adapter-sessions.json)
 *   OPENCODE_ADAPTER_AGENTS_FILE    custom office agents registry override (default ~/.hermes/opencode-adapter-agents.json)
 *   OPENCODE_ADAPTER_CONFIG_FILE    adapter-owned gateway config store override (default ~/.hermes/opencode-adapter-config.json)
 *   OPENCODE_ADAPTER_AGENTS_DIR     custom agent workspace root override (default ~/.hermes/opencode-agents)
 *
 * Hello: Studio accepts adapterType hermes|hermes-agent|demo|custom|opencode
 * (src/lib/gateway/protocol/GatewayBrowserClient.ts, GatewayClient.ts), so
 * hello-ok uses adapterType "opencode" plus adapterName "opencode" and the
 * client treats it as a WebSocket gateway (never the custom HTTP runtime).
 *
 * Office agent ids: OpenCode ids keep slash form server-side
 * (e.g. "strategy/product-manager"). Studio parseAgentIdFromSessionKey
 * (/^agent:([^:]+):/) would survive a slash but not a colon; slashes are
 * still unsafe as ids in URLs/paths, so office ids sanitize every
 * non [A-Za-z0-9-_] run to "-" ("strategy-product-manager") and this
 * adapter keeps an officeId <-> opencodeAgentId registry map.
 *
 * PR45 equivalents (2026-12-12): custom office agents persist in the
 * agents registry file (agents.create/update/delete); agents.files.*
 * read/write REAL files sandboxed to each agent workspace (built-in:
 * /api/agent location.directory; custom: <agents dir>/<officeId>);
 * config.get/set/patch are backed by the adapter-owned config store
 * (never the real OpenCode config). Deviations from upstream PR45
 * (hermes-gateway-adapter): no FS tool-loop tools and no system-prompt
 * assembly from profile/COMPANY.md/workspace-skill files — OpenCode
 * agents already carry their own system prompts from .opencode/agents
 * files and use OpenCode's native file tools sandboxed by the OpenCode
 * server itself; the office file editor uses agents.files.* only.
 * Custom agents chat via the opencode "build" agent with their
 * instructions prepended to the first message of a session (POST
 * /api/session probed fields {agent,title,model} carry no system field,
 * so the prefix approach is used instead of a per-session system prompt).
 */

const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, execFileSync } = require("child_process");
const { randomUUID, createHash } = require("crypto");
const { WebSocketServer } = require("ws");

// ---------------------------------------------------------------------------
// .env loading (same pattern as server/hermes-gateway-adapter.js, CR-11:
// loadRuntimeEnv runs only via applyRuntimeEnv() on the startup path, never
// as an import side effect, so requiring this module has no .env side effect)
// ---------------------------------------------------------------------------

function loadDotenvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    let value = rawValue.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function loadRuntimeEnv() {
  const cwd = process.cwd();
  loadDotenvFile(path.join(cwd, ".env.local"));
  loadDotenvFile(path.join(cwd, ".env"));
}

function readRuntimeConfigFromEnv() {
  return {
    ADAPTER_PORT: parseInt(process.env.OPENCODE_ADAPTER_PORT || "18789", 10),
  };
}

let ADAPTER_PORT = readRuntimeConfigFromEnv().ADAPTER_PORT;

function applyRuntimeEnv() {
  loadRuntimeEnv();
  ADAPTER_PORT = readRuntimeConfigFromEnv().ADAPTER_PORT;
}

function serverBaseUrl() {
  return (process.env.OPENCODE_SERVER_URL || "http://127.0.0.1:4096").replace(/\/+$/, "");
}

function autostartEnabled() {
  const value = (process.env.OPENCODE_SERVER_AUTOSTART || "true").trim().toLowerCase();
  return !["false", "0", "no", "off"].includes(value);
}

let warnedNonJsonSessionsFile = false;

function defaultSessionsFilePath() {
  return path.join(os.homedir(), ".hermes", "opencode-adapter-sessions.json");
}

function sessionsFilePath() {
  const override = process.env.OPENCODE_ADAPTER_SESSIONS_FILE;
  if (!override) return defaultSessionsFilePath();
  if (!/\.json$/i.test(String(override).trim())) {
    if (!warnedNonJsonSessionsFile) {
      warnedNonJsonSessionsFile = true;
      console.warn(
        "[opencode-adapter] OPENCODE_ADAPTER_SESSIONS_FILE must end in .json; ignoring override and using the default registry path."
      );
    }
    return defaultSessionsFilePath();
  }
  return override;
}

function defaultAgentsFilePath() {
  return path.join(os.homedir(), ".hermes", "opencode-adapter-agents.json");
}

function agentsFilePath() {
  const override = process.env.OPENCODE_ADAPTER_AGENTS_FILE;
  return override ? override : defaultAgentsFilePath();
}

function defaultConfigFilePath() {
  return path.join(os.homedir(), ".hermes", "opencode-adapter-config.json");
}

function configFilePath() {
  const override = process.env.OPENCODE_ADAPTER_CONFIG_FILE;
  return override ? override : defaultConfigFilePath();
}

function defaultSessionSettingsFilePath() {
  return path.join(os.homedir(), ".hermes", "opencode-adapter-session-settings.json");
}

function sessionSettingsFilePath() {
  const override = process.env.OPENCODE_ADAPTER_SESSION_SETTINGS_FILE;
  return override ? override : defaultSessionSettingsFilePath();
}

function defaultCustomAgentsDir() {
  return path.join(os.homedir(), ".hermes", "opencode-agents");
}

function customAgentsDir() {
  const override = process.env.OPENCODE_ADAPTER_AGENTS_DIR;
  return override ? override : defaultCustomAgentsDir();
}

function customAgentWorkspace(officeId) {
  return path.join(customAgentsDir(), officeId);
}

const MAX_AGENT_FILE_BYTES = 256 * 1024;

const MAIN_KEY = "main";
const DEFAULT_AGENT_OC_ID = "build";

// Only methods actually implemented below are advertised in hello-ok.
const IMPLEMENTED_METHODS = [
  "agents.list",
  "sessions.list",
  "sessions.preview",
  "sessions.patch",
  "sessions.reset",
  "chat.send",
  "chat.abort",
  "chat.history",
  "agent.wait",
  "status",
  "agents.create",
  "agents.update",
  "agents.delete",
  "agents.files.get",
  "agents.files.set",
  "config.get",
  "config.set",
  "config.patch",
  "skills.status",
  "models.list",
  "exec.approvals.get",
];

// OpenCode agent id -> office display (name + role/title). "plan" is
// deliberately skipped: it is a primary read-only planner with no firm
// charter, and "build" already is the office COO entry point.
const DISPLAY_MAP = {
  build: { name: "Avery (COO)", role: "COO (Orchestrator)" },
  "strategy/product-manager": { name: "Sana (Strategy Lead)", role: "Strategy Lead" },
  "architecture/architect": { name: "Mika (Lead Architect)", role: "Lead Architect" },
  "agents/agent-architect": { name: "Theo (Agents Lead)", role: "Agents Lead" },
  "experience/experience-lead": { name: "Lena (Experience Lead)", role: "Experience Lead" },
  "verification/qa-lead": { name: "Omar (Verification Lead)", role: "Verification Lead" },
  "strategy/roadmap-analyst": { name: "Ivy (Roadmap Analyst)", role: "Roadmap Analyst" },
  "architecture/platform-engineer": { name: "Kai (Platform Engineer)", role: "Platform Engineer" },
  "agents/gateway-engineer": { name: "Devi (Gateway Engineer)", role: "Gateway Engineer" },
  "experience/threejs-engineer": { name: "Rin (Three.js Engineer)", role: "Three.js Engineer" },
  "experience/pixel-office-engineer": { name: "Pax (Pixel Engineer)", role: "Pixel Engineer" },
  "verification/code-reviewer": { name: "Rhea (Code Reviewer)", role: "Code Reviewer" },
  "verification/test-engineer": { name: "Tomas (Test Engineer)", role: "Test Engineer" },
  general: { name: "General (Subagent)", role: "Subagent" },
  explore: { name: "Explore (Scout)", role: "Scout" },
};

const SKIP_AGENT_IDS = new Set(["plan", "compaction", "title", "summary"]);

// ---------------------------------------------------------------------------
// In-memory state
// ---------------------------------------------------------------------------

let fetchImpl = (...args) => fetch(...args);

function _setFetchImplForTests(fn) {
  fetchImpl = typeof fn === "function" ? fn : (...args) => fetch(...args);
}

const officeToOc = new Map();
const ocToOffice = new Map();
let agentCache = [];
let agentCacheFetchedAt = 0;
let agentFetchInFlight = null;
let modelCache = [];
let modelCacheFetchedAt = 0;
let modelFetchInFlight = null;
const AGENTS_CACHE_TTL_MS = 60000;
const MODELS_CACHE_TTL_MS = 60000;
/** Configured-provider discovery cache (60s TTL): {providers:Set, defaultModel:{providerID,id}|null, fetchedAt}. */
let configuredCache = null;
let configuredInFlight = null;
const sessionSettings = new Map();
let sessionSettingsLoaded = false;
const activeRuns = new Map();
/** sessionKey -> tail promise serializing chat sends for that session (CR-02). */
const sessionSendChains = new Map();
/** sessionKey -> {officeAgentId, opencodeAgentId, opencodeSessionId, updatedAt} */
const sessionsRegistry = new Map();
/** officeId -> persisted custom agent entry {id,name,role,title,description,instructions,avatarSeed?,createdAt,instructedSessionKeys} */
const customAgents = new Map();
let customAgentsLoaded = false;
/** location.directory from the last successful /api/agent fetch (built-in workspace root). */
let agentDirectory = "";
let registryLoaded = false;
let serverChild = null;
let serverSpawnPromise = null;

function _resetStateForTests(options = {}) {
  officeToOc.clear();
  ocToOffice.clear();
  agentCache = [];
  agentCacheFetchedAt = 0;
  agentFetchInFlight = null;
  modelCache = [];
  modelCacheFetchedAt = 0;
  modelFetchInFlight = null;
  if (!options.keepSessionSettings) {
    sessionSettings.clear();
    sessionSettingsLoaded = false;
  }
  activeRuns.clear();
  sessionsRegistry.clear();
  sessionSendChains.clear();
  customAgents.clear();
  customAgentsLoaded = false;
  agentDirectory = "";
  warnedNonJsonSessionsFile = false;
  registryLoaded = false;
  configuredCache = null;
  configuredInFlight = null;
}

function randomId() {
  return randomUUID().replace(/-/g, "");
}

function sessionKeyFor(officeAgentId) {
  return `agent:${officeAgentId}:${MAIN_KEY}`;
}

const SESSION_KEY_RE = /^agent:([A-Za-z0-9-_]+):main$/;
const SESSION_KEY_FORMAT = "^agent:[A-Za-z0-9-_]+:main$";
const OPENCODE_SESSION_ID_RE = /^ses_[A-Za-z0-9]+$/;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const SHELL_META_RE = /[&|<>\^%"\r\n]/;

function officeAgentIdFromSessionKey(sessionKey) {
  const match = SESSION_KEY_RE.exec(typeof sessionKey === "string" ? sessionKey : "");
  return match ? match[1] : null;
}

function isWellFormedSessionKey(sessionKey) {
  return typeof sessionKey === "string" && SESSION_KEY_RE.test(sessionKey);
}

function stripBrackets(hostname) {
  const host = String(hostname || "").trim();
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1).toLowerCase() : host.toLowerCase();
}

function isLoopbackHostname(hostname) {
  const host = stripBrackets(hostname);
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

function isAllowedWsOrigin(origin) {
  if (!origin) return true;
  try {
    const url = new URL(String(origin));
    return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

function quoteWindowsArg(arg) {
  const value = String(arg);
  if (value && !/[\s"&]/.test(value)) return value;
  return '"' + value.replace(/"/g, '\\"') + '"';
}

function assertNoShellMetachars(value, label) {
  if (SHELL_META_RE.test(String(value))) {
    throw new Error(`${label} contains shell metacharacters and will not be spawned: ${String(value).slice(0, 120)}`);
  }
}

function shouldSendBasicAuth() {
  try {
    const url = new URL(serverBaseUrl());
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && isLoopbackHostname(url.hostname);
  } catch {
    return false;
  }
}

function sanitizeOfficeAgentId(opencodeAgentId) {
  const sanitized = String(opencodeAgentId)
    .replace(/[^A-Za-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return sanitized || "agent";
}

function resOk(id, payload) {
  return { type: "res", id, ok: true, payload: payload ?? {} };
}

function resErr(id, code, message) {
  return { type: "res", id, ok: false, error: { code, message } };
}

function sanitizeUpstreamError(err) {
  const message = err instanceof Error ? err.message : String(err || "Internal error");
  return message.slice(0, 300);
}

// ---------------------------------------------------------------------------
// Session registry persistence (~/.hermes/opencode-adapter-sessions.json)
// ---------------------------------------------------------------------------

function loadRegistryFromDisk() {
  if (registryLoaded) return;
  registryLoaded = true;
  sessionsRegistry.clear();
  const file = sessionsFilePath();
  try {
    if (!fs.existsSync(file)) return;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const sessions = data && typeof data === "object" ? data.sessions : null;
    if (!sessions || typeof sessions !== "object" || Array.isArray(sessions)) {
      throw new Error("session registry shape invalid (expected { sessions: {...} })");
    }
    let dropped = 0;
    for (const [key, value] of Object.entries(sessions)) {
      const keyMatch = SESSION_KEY_RE.exec(key);
      const valid =
        keyMatch &&
        value &&
        typeof value === "object" &&
        typeof value.opencodeSessionId === "string" &&
        OPENCODE_SESSION_ID_RE.test(value.opencodeSessionId) &&
        typeof value.officeAgentId === "string" &&
        value.officeAgentId.trim() !== "" &&
        value.officeAgentId === keyMatch[1] &&
        typeof value.opencodeAgentId === "string" &&
        value.opencodeAgentId.trim() !== "";
      if (!valid) {
        dropped += 1;
        continue;
      }
      sessionsRegistry.set(key, {
        officeAgentId: value.officeAgentId,
        opencodeAgentId: value.opencodeAgentId,
        opencodeSessionId: value.opencodeSessionId,
        updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : null,
        ...(typeof value.modelSignature === "string" && value.modelSignature
          ? { modelSignature: value.modelSignature }
          : {}),
      });
    }
    if (dropped > 0) {
      console.warn(`[opencode-adapter] Dropped ${dropped} invalid session registry entr${dropped === 1 ? "y" : "ies"} (key must match ${SESSION_KEY_FORMAT}, session id must match ${OPENCODE_SESSION_ID_RE}, ids non-empty and consistent).`);
    }
  } catch (err) {
    sessionsRegistry.clear();
    let quarantinedTo = null;
    try {
      if (fs.existsSync(file)) {
        quarantinedTo = `${file}.corrupt-${Date.now()}`;
        fs.renameSync(file, quarantinedTo);
      }
    } catch (quarantineErr) {
      console.warn("[opencode-adapter] Could not quarantine corrupt session registry:", sanitizeUpstreamError(quarantineErr));
    }
    console.warn(
      `[opencode-adapter] Could not load session registry (starting empty${quarantinedTo ? `; corrupt file quarantined to ${quarantinedTo}` : ""}):`,
      sanitizeUpstreamError(err)
    );
  }
}

function saveRegistryToDisk() {
  const file = sessionsFilePath();
  let tmpFile = null;
  try {
    const sessions = {};
    for (const [key, entry] of sessionsRegistry.entries()) sessions[key] = entry;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    tmpFile = `${file}.tmp-${process.pid}-${randomId()}`;
    fs.writeFileSync(tmpFile, JSON.stringify({ version: 1, sessions }, null, 2), "utf8");
    fs.renameSync(tmpFile, file);
    tmpFile = null;
  } catch (err) {
    if (tmpFile) {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {}
    }
    console.warn("[opencode-adapter] Could not save session registry:", sanitizeUpstreamError(err));
  }
}


// ---------------------------------------------------------------------------
// Shared atomic JSON writes + quarantine (custom agents / config stores)
// ---------------------------------------------------------------------------

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmpFile = `${file}.tmp-${process.pid}-${randomId()}`;
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(value, null, 2) + "\n", "utf8");
    fs.renameSync(tmpFile, file);
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {}
    throw err;
  }
}

function quarantineCorruptFile(file, label) {
  let quarantinedTo = null;
  try {
    if (fs.existsSync(file)) {
      quarantinedTo = `${file}.corrupt-${Date.now()}`;
      fs.renameSync(file, quarantinedTo);
    }
  } catch (quarantineErr) {
    console.warn(`[opencode-adapter] Could not quarantine corrupt ${label}:`, sanitizeUpstreamError(quarantineErr));
  }
  return quarantinedTo;
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

// ---------------------------------------------------------------------------
// Custom office agents persistence (~/.hermes/opencode-adapter-agents.json)
// Custom agents have no OpenCode agent definition: they chat through the
// opencode "build" agent, with their instructions prepended to the first
// message of each session (instructedSessionKeys tracks prefixed keys).
// ---------------------------------------------------------------------------

const CUSTOM_AGENT_ID_RE = /^[A-Za-z0-9-_]+$/;

function normalizeCustomAgentEntry(id, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const agentId = typeof value.id === "string" && value.id ? value.id : id;
  if (typeof agentId !== "string" || !CUSTOM_AGENT_ID_RE.test(agentId)) return null;
  if (typeof value.name !== "string" || !value.name.trim()) return null;
  const str = (v) => (typeof v === "string" ? v : "");
  return {
    id: agentId,
    name: value.name.trim(),
    role: str(value.role),
    title: str(value.title) || str(value.role),
    description: str(value.description),
    instructions: str(value.instructions),
    ...(typeof value.avatarSeed === "string" || typeof value.avatarSeed === "number"
      ? { avatarSeed: value.avatarSeed }
      : {}),
    createdAt:
      typeof value.createdAt === "number" || typeof value.createdAt === "string" ? value.createdAt : null,
    instructedSessionKeys: Array.isArray(value.instructedSessionKeys)
      ? value.instructedSessionKeys.filter((k) => typeof k === "string" && SESSION_KEY_RE.test(k))
      : [],
  };
}

function loadCustomAgentsFromDisk() {
  if (customAgentsLoaded) return;
  customAgentsLoaded = true;
  customAgents.clear();
  const file = agentsFilePath();
  try {
    if (!fs.existsSync(file)) return;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const agents = Array.isArray(data) ? data : isPlainObject(data) ? data.agents : null;
    if (!agents || typeof agents !== "object") {
      throw new Error("custom agents shape invalid (expected { agents: {...} } or [...])");
    }
    const entries = Array.isArray(agents) ? agents.map((a) => [a && a.id, a]) : Object.entries(agents);
    let dropped = 0;
    for (const [id, value] of entries) {
      const normalized = normalizeCustomAgentEntry(id, value);
      if (!normalized) {
        dropped += 1;
        continue;
      }
      customAgents.set(normalized.id, normalized);
    }
    if (dropped > 0) {
      console.warn(`[opencode-adapter] Dropped ${dropped} invalid custom agent entr${dropped === 1 ? "y" : "ies"} (id must match ${CUSTOM_AGENT_ID_RE}, name non-empty).`);
    }
  } catch (err) {
    customAgents.clear();
    const quarantinedTo = quarantineCorruptFile(file, "custom agents registry");
    console.warn(
      `[opencode-adapter] Could not load custom agents (starting empty${quarantinedTo ? `; corrupt file quarantined to ${quarantinedTo}` : ""}):`,
      sanitizeUpstreamError(err)
    );
  }
}

function saveCustomAgentsToDisk() {
  try {
    const agents = {};
    for (const [agentId, entry] of customAgents.entries()) agents[agentId] = entry;
    writeJsonAtomic(agentsFilePath(), { version: 1, agents });
    return true;
  } catch (err) {
    console.warn("[opencode-adapter] Could not save custom agents:", sanitizeUpstreamError(err));
    return false;
  }
}

// Per-session model/thinking settings persistence (~/.hermes/opencode-adapter-
// session-settings.json): model + reasoning effort chosen in the office must
// survive adapter restarts, just like the session registry itself.
function loadSessionSettingsFromDisk() {
  if (sessionSettingsLoaded) return;
  sessionSettingsLoaded = true;
  sessionSettings.clear();
  const file = sessionSettingsFilePath();
  try {
    if (!fs.existsSync(file)) return;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const sessions = isPlainObject(data) ? data.sessions : null;
    if (!isPlainObject(sessions)) {
      throw new Error("session settings shape invalid (expected { sessions: {...} })");
    }
    for (const [key, value] of Object.entries(sessions)) {
      if (!SESSION_KEY_RE.test(key) || !isPlainObject(value)) continue;
      const entry = {};
      if (typeof value.model === "string" && value.model.trim()) entry.model = value.model.trim();
      if (typeof value.modelProvider === "string" && value.modelProvider.trim()) {
        entry.modelProvider = value.modelProvider.trim();
      }
      if (typeof value.thinkingLevel === "string" && value.thinkingLevel.trim()) {
        entry.thinkingLevel = value.thinkingLevel.trim();
      }
      if (Object.keys(entry).length > 0) sessionSettings.set(key, entry);
    }
  } catch (err) {
    sessionSettings.clear();
    const quarantinedTo = quarantineCorruptFile(file, "session settings");
    console.warn(
      `[opencode-adapter] Could not load session settings (starting empty${quarantinedTo ? `; corrupt file quarantined to ${quarantinedTo}` : ""}):`,
      sanitizeUpstreamError(err)
    );
  }
}

function saveSessionSettingsToDisk() {
  try {
    const sessions = {};
    for (const [key, entry] of sessionSettings.entries()) sessions[key] = entry;
    writeJsonAtomic(sessionSettingsFilePath(), { version: 1, sessions });
    return true;
  } catch (err) {
    console.warn("[opencode-adapter] Could not save session settings:", sanitizeUpstreamError(err));
    return false;
  }
}

function removeCustomAgentWorkspaceDir(officeId) {
  if (typeof officeId !== "string" || !CUSTOM_AGENT_ID_RE.test(officeId)) return false;
  const root = path.resolve(customAgentsDir());
  const target = path.resolve(root, officeId);
  if (path.dirname(target) !== root || target === root) return false;
  try {
    let lst = null;
    try { lst = fs.lstatSync(target); } catch {}
    if (lst && lst.isSymbolicLink()) fs.unlinkSync(target);
    else fs.rmSync(target, { recursive: true, force: true });
    return true;
  } catch (err) {
    console.warn("[opencode-adapter] Could not remove custom agent workspace:", sanitizeUpstreamError(err));
    return false;
  }
}

function customAgentListEntry(entry) {
  return {
    id: entry.id,
    name: entry.name,
    workspace: customAgentWorkspace(entry.id),
    identity: { name: entry.name, emoji: "🤖" },
    role: entry.role,
    ...(entry.title ? { title: entry.title } : {}),
    ...(entry.description ? { description: entry.description } : {}),
  };
}

function mergedAgentsList(builtinAgents) {
  loadCustomAgentsFromDisk();
  const builtinIds = new Set((builtinAgents || []).map((a) => a.id));
  const customs = [...customAgents.values()]
    .filter((entry) => !builtinIds.has(entry.id))
    .map(customAgentListEntry);
  return [...(builtinAgents || []), ...customs];
}

function slugForCustomAgent(name) {
  const slug = String(name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "custom-agent";
}

function uniqueCustomAgentId(base) {
  const taken = new Set([...customAgents.keys(), ...officeToOc.keys(), ...agentCache.map((a) => a.id)]);
  let candidate = base;
  let suffix = 2;
  while (taken.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

// ---------------------------------------------------------------------------
// Adapter-owned gateway config store (~/.hermes/opencode-adapter-config.json)
// Backs config.get/set/patch for the Studio skills-allowlist / overrides /
// reload-mode flows. Deliberately NOT the real OpenCode config: writing it
// would change server behavior, and the store must round-trip verbatim.
// ---------------------------------------------------------------------------

function loadConfigStore() {
  const file = configFilePath();
  if (!fs.existsSync(file)) return { exists: false, data: {}, hash: "" };
  try {
    const raw = fs.readFileSync(file, "utf8");
    const data = JSON.parse(raw);
    if (!isPlainObject(data)) throw new Error("config store shape invalid (expected a JSON object)");
    return { exists: true, data, hash: createHash("sha256").update(raw).digest("hex").slice(0, 16) };
  } catch (err) {
    const quarantinedTo = quarantineCorruptFile(file, "config store");
    console.warn(
      `[opencode-adapter] Could not load config store (starting empty${quarantinedTo ? `; corrupt file quarantined to ${quarantinedTo}` : ""}):`,
      sanitizeUpstreamError(err)
    );
    return { exists: false, data: {}, hash: "" };
  }
}

function saveConfigStore(data) {
  const file = configFilePath();
  writeJsonAtomic(file, data);
  const raw = fs.readFileSync(file, "utf8");
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

function configView(data) {
  return {
    gateway: { reload: { mode: "hot" } },
    opencode: { serverUrl: serverBaseUrl(), adapter: "opencode" },
    ...data,
  };
}

function parseConfigObjectParam(p, method) {
  if (typeof p.raw === "string") {
    let parsed;
    try {
      parsed = JSON.parse(p.raw);
    } catch (err) {
      throw new Error(`Invalid config payload: ${sanitizeUpstreamError(err)}`);
    }
    if (!isPlainObject(parsed)) throw new Error("Invalid config payload: expected a JSON object");
    return parsed;
  }
  for (const key of ["config", "file", "patch"]) {
    if (isPlainObject(p[key])) return p[key];
  }
  throw new Error(`${method} requires a config object (raw JSON string, config, or patch)`);
}

// ---------------------------------------------------------------------------
// Agent file workspaces (agents.files.get/set on real fs, sandboxed)
// Built-in workspace: the OpenCode server location.directory from
// /api/agent. Custom workspace: <agents dir>/<officeId>/ (created on
// demand). Paths must resolve inside the workspace; absolute paths and
// ".." escapes are refused. Text only, 256KB cap on read and write.
// ---------------------------------------------------------------------------

async function resolveAgentWorkspaceForFiles(officeAgentId) {
  loadCustomAgentsFromDisk();
  if (customAgents.has(officeAgentId)) {
    return { workspace: customAgentWorkspace(officeAgentId), custom: true };
  }
  try {
    await fetchOpenCodeAgents({ ensure: false });
  } catch {}
  const hit = agentCache.find((a) => a.id === officeAgentId);
  if (hit) {
    const workspace = hit.workspace || agentDirectory;
    return workspace ? { workspace, custom: false } : null;
  }
  if (officeToOc.has(officeAgentId)) {
    return agentDirectory ? { workspace: agentDirectory, custom: false } : null;
  }
  return null;
}

function realpathNearestExisting(targetPath) {
  let current = path.resolve(targetPath);
  const remainder = [];
  for (;;) {
    try {
      const realCurrent = fs.realpathSync(current);
      return remainder.length ? path.join(realCurrent, ...remainder) : realCurrent;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(targetPath);
      remainder.unshift(path.basename(current));
      current = parent;
    }
  }
}

function isPathWithinRealRoot(realRoot, realTarget) {
  return realTarget === realRoot || realTarget.startsWith(realRoot + path.sep);
}

function bareStoredModel(model, modelProvider) {
  if (typeof model !== "string" || !model) return "";
  if (modelProvider) return model;
  return parseModelRefString(model)?.id || model;
}

function storedModelProvider(model, modelProvider) {
  if (typeof modelProvider === "string" && modelProvider) return modelProvider;
  return parseModelRefString(model)?.providerID || "";
}

function resolveWorkspaceFilePath(workspace, name) {
  if (typeof name !== "string" || !name.trim()) throw new Error("file name is required");
  if (path.isAbsolute(name)) throw new Error(`Refusing absolute file path outside the agent workspace: ${name}`);
  const resolvedWorkspace = path.resolve(workspace);
  const resolvedTarget = path.resolve(resolvedWorkspace, name);
  if (resolvedTarget !== resolvedWorkspace && !resolvedTarget.startsWith(resolvedWorkspace + path.sep)) {
    throw new Error(`Refusing file path outside the agent workspace: ${name}`);
  }
  if (resolvedTarget === resolvedWorkspace) {
    throw new Error(`Refusing the workspace root as a file path: ${name}`);
  }
  let lst = null;
  try { lst = fs.lstatSync(resolvedTarget); } catch {}
  if (lst && lst.isSymbolicLink()) {
    throw new Error(`Refusing symlink file path in the agent workspace: ${name}`);
  }
  const realWorkspace = realpathNearestExisting(resolvedWorkspace);
  const realTarget = realpathNearestExisting(resolvedTarget);
  if (!isPathWithinRealRoot(realWorkspace, realTarget) || realTarget === realWorkspace) {
    throw new Error(`Refusing file path outside the agent workspace: ${name}`);
  }
  return resolvedTarget;
}

function fileHandlerError(id, err) {
  const message = sanitizeUpstreamError(err);
  const code = /Refusing|file name is required|exceeds/.test(message) ? "invalid_params" : "internal_error";
  return resErr(id, code, message);
}

// ---------------------------------------------------------------------------
// OpenCode server HTTP client
// ---------------------------------------------------------------------------

async function readResponseBodyCapped(res, method, pathname) {
  const tooLarge = () => {
    const err = new Error(`OpenCode ${method} ${pathname} response exceeds the ${MAX_RESPONSE_BYTES}-byte cap`);
    err.code = "response_too_large";
    return err;
  };
  if (res && res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.length;
        if (total > MAX_RESPONSE_BYTES) {
          try {
            await reader.cancel();
          } catch {}
          throw tooLarge();
        }
        chunks.push(Buffer.from(value));
      }
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  if (res && typeof res.text === "function") {
    const text = await res.text();
    if (typeof text === "string" && Buffer.byteLength(text, "utf8") > MAX_RESPONSE_BYTES) throw tooLarge();
    return text || "";
  }
  if (res && typeof res.json === "function") {
    const json = await res.json();
    const text = json === undefined ? "" : JSON.stringify(json);
    if (Buffer.byteLength(text, "utf8") > MAX_RESPONSE_BYTES) throw tooLarge();
    return text;
  }
  return "";
}

async function ocFetch(pathname, options = {}) {
  const method = options.method || "GET";
  const headers = { Accept: "application/json" };
  const password = process.env.OPENCODE_SERVER_PASSWORD || process.env.OPENCODE_PASSWORD || "";
  if (password && shouldSendBasicAuth()) {
    headers.Authorization = "Basic " + Buffer.from(`opencode:${password}`).toString("base64");
  }
  const opts = { method, headers };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(options.body);
  }
  const timeoutMs = typeof options.timeoutMs === "number" ? options.timeoutMs : 30000;
  if (timeoutMs > 0 && typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    opts.signal = AbortSignal.timeout(timeoutMs);
  }
  const res = await fetchImpl(`${serverBaseUrl()}${pathname}`, opts);
  const status = typeof res?.status === "number" ? res.status : 0;
  const text = await readResponseBodyCapped(res, method, pathname);
  if (status >= 400) {
    const err = new Error(`OpenCode ${method} ${pathname} failed (${status})${text ? `: ${text.slice(0, 200)}` : ""}`);
    err.status = status;
    throw err;
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// "ok" = authenticated /api/info answered, "reachable" = HTTP answered but
// not ok (e.g. 401 bad password), "down" = network error (spawn candidates).
async function probeServer() {
  try {
    await ocFetch("/api/info", { timeoutMs: 3000 });
    return "ok";
  } catch (err) {
    if (err && typeof err.status === "number") return "reachable";
    return "down";
  }
}

function binaryKindFor(cmdPath) {
  const value = String(cmdPath);
  if (/\.ps1$/i.test(value)) return "ps1";
  if (/\.cmd$|\.bat$/i.test(value)) return "cmd";
  return "exe";
}

function resolveOpenCodeBinary() {
  const explicit = process.env.OPENCODE_BIN;
  if (explicit) {
    assertNoShellMetachars(explicit, "OPENCODE_BIN");
    return { cmd: explicit, kind: binaryKindFor(explicit) };
  }
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const names =
    process.platform === "win32" ? ["opencode.cmd", "opencode.exe", "opencode.ps1", "opencode"] : ["opencode"];
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (SHELL_META_RE.test(candidate)) continue;
      try {
        if (fs.existsSync(candidate)) {
          return { cmd: candidate, kind: binaryKindFor(candidate) };
        }
      } catch {}
    }
  }
  // Last resort: plain "opencode" spawned with shell:false (never a shell
  // string). If it cannot be resolved, the child 'error' event fail-fasts
  // readiness instead of stalling for the full timeout (CR-09).
  return { cmd: "opencode", kind: "exe" };
}

function buildSpawnCommand(binary, port, hostname) {
  assertNoShellMetachars(binary.cmd, "OpenCode binary path");
  const fixedArgs = ["serve", "--port", String(port), "--hostname", String(hostname)];
  if (binary.kind === "cmd") {
    const commandLine = [binary.cmd, ...fixedArgs].map(quoteWindowsArg).join(" ");
    const comspec = process.env.ComSpec || process.env.COMSPEC || "cmd.exe";
    return { command: comspec, args: ["/d", "/s", "/c", commandLine], shell: false };
  }
  if (binary.kind === "ps1") {
    return {
      command: "powershell",
      args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", binary.cmd, ...fixedArgs],
      shell: false,
    };
  }
  return { command: binary.cmd, args: fixedArgs, shell: false };
}

function killServerChild() {
  if (!serverChild) return Promise.resolve();
  const child = serverChild;
  serverChild = null;
  try {
    if (process.platform === "win32" && child.pid) {
      // Killing the .cmd shim alone orphans the real opencode.exe on
      // Windows (probed); taskkill /T takes the whole tree down.
      try {
        execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        return Promise.resolve();
      } catch {}
    }
    if (process.platform !== "win32" && child.pid) {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        try {
          child.kill("SIGTERM");
        } catch {}
      }
      return new Promise((resolve) => {
        setTimeout(() => {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            try {
              child.kill("SIGKILL");
            } catch {}
          }
          resolve();
        }, 2000);
      });
    }
    try {
      child.kill("SIGTERM");
    } catch {}
    return new Promise((resolve) => {
      setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {}
        resolve();
      }, 2000);
    });
  } catch {
    return Promise.resolve();
  }
}

async function spawnAndWait() {
  let parsedUrl = null;
  try {
    parsedUrl = new URL(serverBaseUrl());
  } catch {}
  const hostname = stripBrackets(parsedUrl?.hostname || "127.0.0.1");
  if (!isLoopbackHostname(hostname)) {
    console.warn(
      `[opencode-adapter] Refusing to autostart OpenCode server for non-loopback hostname ${hostname || "(empty)"} (autostart is loopback-only).`
    );
    return false;
  }
  const portNumber = parsedUrl?.port ? Number(parsedUrl.port) : 4096;
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
    console.warn("[opencode-adapter] Refusing to autostart OpenCode server: invalid port in OPENCODE_SERVER_URL.");
    return false;
  }
  const port = String(portNumber);
  let spawnCommand;
  try {
    spawnCommand = buildSpawnCommand(resolveOpenCodeBinary(), port, hostname);
  } catch (err) {
    console.warn("[opencode-adapter] Refusing to autostart OpenCode server:", sanitizeUpstreamError(err));
    return false;
  }
  console.log(`[opencode-adapter] Starting OpenCode server: ${spawnCommand.command} ${spawnCommand.args.join(" ")}`);
  const child = spawn(spawnCommand.command, spawnCommand.args, {
    cwd: process.cwd(),
    shell: false,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverChild = child;
  let exited = false;
  child.on("exit", () => {
    exited = true;
    if (serverChild === child) serverChild = null;
  });
  child.on("error", (err) => {
    exited = true;
    if (serverChild === child) serverChild = null;
    console.warn("[opencode-adapter] OpenCode server spawn error:", sanitizeUpstreamError(err));
  });
  const wire = (stream, log) => {
    if (!stream) return;
    stream.on("data", (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (line) log(`[opencode-server] ${line}`);
      }
    });
  };
  wire(child.stdout, console.log);
  wire(child.stderr, console.error);

  // Readiness needs more than /api/info: on a freshly spawned server the
  // HTTP layer answers before project agents (.opencode/agents) finish
  // loading, so an immediate /api/agent can return built-ins only (probed
  // live). Require a non-empty agent signature stable across >=3 polls
  // spanning >=2s; at the deadline, a healthy /api/info counts as ready.
  const deadline = Date.now() + 45000;
  let lastAgentSignature = null;
  let stablePolls = 0;
  let stableSince = 0;
  let infoOk = false;
  while (Date.now() < deadline) {
    if (exited) break;
    if ((await probeServer()) === "ok") {
      infoOk = true;
      try {
        const data = await ocFetch("/api/agent", { timeoutMs: 3000 });
        const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
        const signature = raw.map((a) => a?.id).filter(Boolean).join(",");
        const now = Date.now();
        if (!signature) {
          lastAgentSignature = null;
          stablePolls = 0;
          stableSince = 0;
        } else if (signature === lastAgentSignature) {
          stablePolls += 1;
          if (stablePolls >= 3 && now - stableSince >= 2000) return true;
        } else {
          lastAgentSignature = signature;
          stablePolls = 1;
          stableSince = now;
        }
      } catch {}
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (exited) {
    console.warn("[opencode-adapter] OpenCode server exited before becoming reachable.");
    killServerChild();
    return false;
  }
  if (infoOk || (await probeServer()) === "ok") {
    return true;
  }
  console.warn("[opencode-adapter] OpenCode server not reachable within 45s.");
  killServerChild();
  return false;
}

async function ensureOpenCodeServer() {
  const state = await probeServer();
  if (state !== "down") return true;
  if (!autostartEnabled()) return false;
  if (!serverSpawnPromise) {
    serverSpawnPromise = spawnAndWait()
      .catch((err) => {
        console.warn("[opencode-adapter] Could not autostart OpenCode server:", sanitizeUpstreamError(err));
        return false;
      })
      .finally(() => {
        serverSpawnPromise = null;
      });
  }
  return serverSpawnPromise;
}

// ---------------------------------------------------------------------------
// Agents / models mapping
// ---------------------------------------------------------------------------

function mapOpenCodeAgents(rawList, directory) {
  officeToOc.clear();
  ocToOffice.clear();
  const out = [];
  const usedOfficeIds = new Set();
  const seenOcIds = new Set();
  for (const agent of rawList || []) {
    if (!agent || typeof agent.id !== "string" || !agent.id) continue;
    if (agent.hidden === true || agent.mode === "hidden" || SKIP_AGENT_IDS.has(agent.id)) continue;
    if (seenOcIds.has(agent.id)) continue;
    seenOcIds.add(agent.id);
    const baseOfficeId = sanitizeOfficeAgentId(agent.id);
    let officeId = baseOfficeId;
    let suffix = 2;
    while (usedOfficeIds.has(officeId)) {
      officeId = `${baseOfficeId}-${suffix}`;
      suffix += 1;
    }
    usedOfficeIds.add(officeId);
    officeToOc.set(officeId, agent.id);
    ocToOffice.set(agent.id, officeId);
    const display = DISPLAY_MAP[agent.id];
    const name =
      display?.name ||
      (typeof agent.name === "string" && agent.name.trim() ? agent.name.trim() : agent.id);
    const role = display?.role || (typeof agent.mode === "string" ? agent.mode : "");
    out.push({
      id: officeId,
      name,
      workspace: directory,
      identity: { name, emoji: "🤖" },
      role,
      ...(display ? { title: display.role } : {}),
    });
  }
  return out;
}

async function fetchOpenCodeAgents(options = {}) {
  // TTL cache + in-flight dedupe: hydration fans out to many concurrent
  // sessions.list calls, and re-fetching the 57KB agent directory per call
  // was a visible connect/send delay. Built-in agents change only with an
  // OpenCode restart/config edit; custom agents merge adapter-side.
  if (agentCache.length > 0 && Date.now() - agentCacheFetchedAt < AGENTS_CACHE_TTL_MS) {
    return agentCache;
  }
  if (agentFetchInFlight) return agentFetchInFlight;
  agentFetchInFlight = (async () => {
    if (options.ensure !== false) await ensureOpenCodeServer();
    let data;
    try {
      data = await ocFetch("/api/agent");
    } catch (err) {
      if (agentCache.length > 0) return agentCache;
      throw err;
    }
    const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
    if (raw.length === 0 && agentCache.length > 0) return agentCache;
    const directory =
      data && !Array.isArray(data) && data.location && typeof data.location.directory === "string"
        ? data.location.directory
        : "";
    agentDirectory = directory;
    agentCache = mapOpenCodeAgents(raw, directory);
    agentCacheFetchedAt = Date.now();
    return agentCache;
  })().finally(() => {
    agentFetchInFlight = null;
  });
  return agentFetchInFlight;
}

const CONFIGURED_PROVIDERS_TTL_MS = 60000;

function parseConfigModelRef(value) {
  if (!value || typeof value !== "object") return parseModelRefString(value);
  const providerID = typeof value.providerID === "string" && value.providerID ? value.providerID : "";
  const id =
    typeof value.id === "string" && value.id ? value.id : typeof value.model === "string" ? value.model : "";
  if (!providerID || !id) return null;
  return { providerID, id };
}

function configuredProvidersFromConfig(data) {
  const providers = new Set();
  let defaultModel = null;
  const entries = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
  for (const entry of entries) {
    const info = entry && typeof entry === "object" ? entry.info : null;
    if (!info || typeof info !== "object") continue;
    // Entries are listed global-first, project later (probed): a later
    // document's model wins, mirroring config override order.
    const model = parseConfigModelRef(info.model);
    if (model) {
      defaultModel = model;
      providers.add(model.providerID);
    }
    if (info.providers && typeof info.providers === "object" && !Array.isArray(info.providers)) {
      for (const providerID of Object.keys(info.providers)) {
        if (providerID) providers.add(providerID);
      }
    }
    if (info.agents && typeof info.agents === "object" && !Array.isArray(info.agents)) {
      for (const agent of Object.values(info.agents)) {
        const ref = agent && typeof agent === "object" ? parseConfigModelRef(agent.model) : null;
        if (ref) providers.add(ref.providerID);
      }
    }
  }
  return { providers, defaultModel };
}

// Best-effort discovery of the providers configured on this OpenCode instance
// (see the probed routes in the header comment). Never throws: each route is
// probed independently and a failure just contributes nothing. Only provider
// ids (and the default model ref) are retained; provider settings and
// credential values are secrets and are never retained/logged/forwarded.
async function refreshConfiguredProviders() {
  const providers = new Set();
  let defaultModel = null;
  try {
    const data = await ocFetch("/api/provider", { timeoutMs: 5000 });
    const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
    for (const provider of raw) {
      if (!provider || typeof provider.id !== "string" || !provider.id) continue;
      const apiKey =
        provider.settings && typeof provider.settings === "object" ? provider.settings.apiKey : "";
      if (provider.activation === "enabled" || (typeof apiKey === "string" && apiKey.length > 0)) {
        providers.add(provider.id);
      }
    }
  } catch {}
  try {
    const data = await ocFetch("/api/credential", { timeoutMs: 5000 });
    const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
    for (const credential of raw) {
      // Only integrationID + active are read; credential values are secrets.
      if (
        credential &&
        credential.active === true &&
        typeof credential.integrationID === "string" &&
        credential.integrationID
      ) {
        providers.add(credential.integrationID);
      }
    }
  } catch {}
  try {
    const data = await ocFetch("/api/config", { timeoutMs: 5000 });
    const fromConfig = configuredProvidersFromConfig(data);
    for (const providerID of fromConfig.providers) providers.add(providerID);
    defaultModel = fromConfig.defaultModel;
  } catch {}
  return { providers, defaultModel };
}

async function getConfiguredProviders() {
  if (configuredCache && Date.now() - configuredCache.fetchedAt < CONFIGURED_PROVIDERS_TTL_MS) {
    return configuredCache;
  }
  if (!configuredInFlight) {
    configuredInFlight = refreshConfiguredProviders()
      .then((fresh) => {
        configuredCache = {
          providers: fresh.providers,
          defaultModel: fresh.defaultModel,
          fetchedAt: Date.now(),
        };
        return configuredCache;
      })
      .finally(() => {
        configuredInFlight = null;
      });
  }
  return configuredInFlight;
}

function hasConfiguredDiscovery(discovery) {
  return Boolean(
    discovery &&
      ((discovery.providers && discovery.providers.size > 0) || discovery.defaultModel?.providerID)
  );
}

function isProviderConfigured(discovery, providerID) {
  if (!discovery || !providerID) return false;
  if (discovery.providers && discovery.providers.size > 0) return discovery.providers.has(providerID);
  return discovery.defaultModel?.providerID === providerID;
}

function filterModelsToConfigured(models, discovery) {
  if (!Array.isArray(models)) return models;
  const configured = hasConfiguredDiscovery(discovery)
    ? models.filter((m) => isProviderConfigured(discovery, m.provider))
    : models;
  // Firm policy (2026-12-12): the office only ever offers OpenCode-provider
  // models in the picker. When the catalog has any opencode models, every
  // other provider is dropped even if configured; the configured list is
  // only a fallback for catalogs with no opencode entries at all.
  const opencodeOnly = configured.filter((m) => m.provider === "opencode");
  const filtered = opencodeOnly.length > 0 ? opencodeOnly : configured;
  const firm = parseModelRefString(readFirmModelSetting());
  let pin = null;
  if (firm) {
    pin = filtered.find((m) =>
      firm.providerID ? m.provider === firm.providerID && m.id === firm.id : m.id === firm.id,
    );
    // Exclusive firm model (supersedes pin-first + explicit-wins): when a
    // firm model is configured and present in the catalog, it is the ONLY
    // model offered. Falls through to the full list only if absent.
    if (pin) return [pin];
  }
  if (!pin && discovery?.defaultModel) {
    const defRef = discovery.defaultModel;
    pin = filtered.find((m) => m.provider === defRef.providerID && m.id === defRef.id);
  }
  if (pin) return [pin, ...filtered.filter((m) => m !== pin)];
  return filtered;
}

function variantIdsForModel(m) {
  // OpenCode variants carry reasoning efforts (settings.reasoningEffort)
  // per model; only those ids are reasoning efforts the office can offer.
  const raw = Array.isArray(m?.variants) ? m.variants : [];
  const ids = [];
  for (const entry of raw) {
    if (typeof entry === "string" && entry.trim()) {
      ids.push(entry.trim());
    } else if (entry && typeof entry === "object" && typeof entry.id === "string" && entry.id.trim()) {
      const effort = entry.settings && typeof entry.settings === "object" ? entry.settings.reasoningEffort : undefined;
      if (typeof effort === "string" && effort.trim()) ids.push(entry.id.trim());
    }
  }
  return ids;
}

async function fetchOpenCodeModels() {
  // TTL cache + in-flight dedupe (mirrors the providers discovery cache):
  // the catalog is ~650KB / hundreds of models, and sessions.list/chat.send
  // resolution previously re-fetched it on every call.
  if (modelCache.length > 0 && Date.now() - modelCacheFetchedAt < MODELS_CACHE_TTL_MS) {
    return modelCache;
  }
  if (modelFetchInFlight) return modelFetchInFlight;
  modelFetchInFlight = (async () => {
    try {
      await ensureOpenCodeServer();
      const data = await ocFetch("/api/model");
      const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
      const catalog = raw
        .filter((m) => m && typeof m === "object")
        .map((m) => {
          const variants = variantIdsForModel(m);
          return {
            id: typeof m.modelID === "string" && m.modelID ? m.modelID : typeof m.id === "string" ? m.id : "",
            name: typeof m.name === "string" && m.name ? m.name : typeof m.modelID === "string" ? m.modelID : "",
            provider: typeof m.providerID === "string" ? m.providerID : "",
            variants,
            reasoning: variants.length > 0,
          };
        })
        .filter((m) => m.id);
      const discovery = await getConfiguredProviders().catch(() => null);
      modelCache = filterModelsToConfigured(catalog, discovery);
      modelCacheFetchedAt = Date.now();
      return modelCache;
    } catch (err) {
      if (modelCache.length > 0) return modelCache;
      throw err;
    }
  })().finally(() => {
    modelFetchInFlight = null;
  });
  return modelFetchInFlight;
}

function parseModelRefString(model) {
  if (typeof model !== "string" || !model.trim()) return null;
  const trimmed = model.trim();
  const slash = trimmed.indexOf("/");
  if (slash > 0) return { providerID: trimmed.slice(0, slash), id: trimmed.slice(slash + 1) };
  return { id: trimmed };
}

function readFirmModelSetting() {
  const envModel = (process.env.OPENCODE_FIRM_MODEL || "").trim();
  if (envModel) return envModel;
  try {
    const settingsPath = process.env.OPENCODE_ADAPTER_SETTINGS_FILE || path.join(os.homedir(), ".hermes", "hermes3d", "settings.json");
    const raw = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    const v = raw?.gateway?.firmModel;
    return typeof v === "string" && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

async function resolveModelRef(model) {
  const parsed = parseModelRefString(model);
  if (!parsed) return null;
  if (parsed.providerID) {
    // Defense in depth (2026-12-12): a UI-selected model whose provider is
    // not configured on this instance (e.g. an unconfigured-provider catalog
    // entry the Studio combobox defaulted to) resolves to null instead of a
    // fabricated ref. chat.send then proceeds with the server default model
    // silently; sessions.patch surfaces the CR-10 not_found. When no
    // configured provider is discoverable (older server / discovery down)
    // the parsed ref is kept, preserving the previous behavior.
    const discovery = await getConfiguredProviders().catch(() => null);
    if (hasConfiguredDiscovery(discovery) && !isProviderConfigured(discovery, parsed.providerID)) {
      return null;
    }
    return parsed;
  }
  try {
    const models = await fetchOpenCodeModels();
    const hit = models.find((m) => m.id === parsed.id);
    if (hit) return { providerID: hit.provider, id: hit.id };
  } catch {}
  return null;
}

async function resolveFirmModelRef(firmModel) {
  const parsed = parseModelRefString(firmModel);
  if (!parsed) return null;
  try {
    const models = await fetchOpenCodeModels();
    const hit = models.find((m) => {
      if (!m) return false;
      if (parsed.providerID) return m.provider === parsed.providerID && m.id === parsed.id;
      return m.id === parsed.id;
    });
    if (hit) return { providerID: hit.provider || parsed.providerID, id: hit.id || parsed.id };
  } catch {}
  return resolveModelRef(firmModel);
}

function defaultOfficeAgentId() {
  return ocToOffice.get(DEFAULT_AGENT_OC_ID) || DEFAULT_AGENT_OC_ID;
}

// ---------------------------------------------------------------------------
// Messages mapping (server returns newest-first; office history is oldest-first)
// ---------------------------------------------------------------------------

function textFromParts(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const part of content) {
    if (typeof part === "string") parts.push(part);
    else if (part && typeof part.text === "string") parts.push(part.text);
    else if (part && part.content && typeof part.content.text === "string") parts.push(part.content.text);
  }
  return parts.join("");
}

function mapOpenCodeMessages(rawDesc) {
  const messages = Array.isArray(rawDesc) ? [...rawDesc].reverse() : [];
  const out = [];
  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    if (msg.type === "user") {
      const text =
        typeof msg.text === "string"
          ? msg.text
          : msg.payload && typeof msg.payload.text === "string"
            ? msg.payload.text
            : textFromParts(msg.content);
      out.push({ role: "user", content: text });
    } else if (msg.type === "assistant") {
      let text = textFromParts(msg.content);
      if (!text && msg.error && typeof msg.error.message === "string") text = msg.error.message;
      out.push({ role: "assistant", content: text });
    }
  }
  return out;
}

async function fetchOpenCodeMessages(opencodeSessionId, limit) {
  const suffix =
    typeof limit === "number" && Number.isFinite(limit) && limit > 0
      ? `?limit=${Math.floor(limit)}`
      : "";
  const data = await ocFetch(`/api/session/${encodeURIComponent(opencodeSessionId)}/message${suffix}`);
  const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return raw;
}

function modelRefSignature(modelRef) {
  if (!modelRef || typeof modelRef !== "object") return "";
  return `${modelRef.providerID || ""}/${modelRef.id || ""}@${modelRef.variant || ""}`;
}

async function ensureOpenCodeSession({ sessionKey, officeAgentId, opencodeAgentId, modelRef }) {
  loadRegistryFromDisk();
  const existing = sessionsRegistry.get(sessionKey);
  if (existing?.opencodeSessionId) {
    const signature = modelRefSignature(modelRef);
    if (modelRef && signature !== existing.modelSignature) {
      try {
        await ocFetch(`/api/session/${encodeURIComponent(existing.opencodeSessionId)}/model`, { method: "POST", body: { model: modelRef } });
        existing.modelSignature = signature;
        saveRegistryToDisk();
      } catch {}
    }
    return existing.opencodeSessionId;
  }
  const body = { agent: opencodeAgentId };
  if (modelRef) body.model = modelRef;
  const created = await ocFetch("/api/session", { method: "POST", body });
  const sessionId = created?.data?.id;
  if (!sessionId) throw new Error("OpenCode session create returned no session id");
  sessionsRegistry.set(sessionKey, {
    officeAgentId,
    opencodeAgentId,
    opencodeSessionId: sessionId,
    updatedAt: Date.now(),
    ...(modelRef ? { modelSignature: modelRefSignature(modelRef) } : {}),
  });
  saveRegistryToDisk();
  return sessionId;
}

// ---------------------------------------------------------------------------
// Gateway methods
// ---------------------------------------------------------------------------

async function handleMethod(method, params, id, sendEvent) {
  const p = params || {};

  switch (method) {
    case "agents.list": {
      try {
        const agents = mergedAgentsList(await fetchOpenCodeAgents());
        const defaultId = ocToOffice.get(DEFAULT_AGENT_OC_ID) || agents[0]?.id || DEFAULT_AGENT_OC_ID;
        return resOk(id, { defaultId, mainKey: MAIN_KEY, agents });
      } catch (err) {
        return resErr(id, "internal_error", `OpenCode server unreachable at ${serverBaseUrl()}: ${sanitizeUpstreamError(err)}`);
      }
    }


    case "agents.create": {
      try {
        await fetchOpenCodeAgents({ ensure: false });
      } catch {}
      loadCustomAgentsFromDisk();
      const name = typeof p.name === "string" && p.name.trim() ? p.name.trim() : "Custom Agent";
      const role = typeof p.role === "string" ? p.role.trim() : "";
      const title = typeof p.title === "string" && p.title.trim() ? p.title.trim() : role;
      const description = typeof p.description === "string" ? p.description.trim() : "";
      const instructions =
        typeof p.instructions === "string"
          ? p.instructions
          : typeof p.systemPrompt === "string"
            ? p.systemPrompt
            : "";
      const agentId = uniqueCustomAgentId(slugForCustomAgent(name));
      const entry = {
        id: agentId,
        name,
        role,
        title,
        description,
        instructions,
        ...(p.avatarSeed !== undefined ? { avatarSeed: p.avatarSeed } : {}),
        createdAt: new Date().toISOString(),
        instructedSessionKeys: [],
      };
      customAgents.set(agentId, entry);
      if (!saveCustomAgentsToDisk()) {
        customAgents.delete(agentId);
        return resErr(id, "internal_error", "Could not persist custom agent");
      }
      try {
        fs.mkdirSync(customAgentWorkspace(agentId), { recursive: true });
      } catch {}
      return resOk(id, { agentId, name, workspace: customAgentWorkspace(agentId), role, title });
    }

    case "agents.update": {
      loadCustomAgentsFromDisk();
      const agentId = typeof p.agentId === "string" ? p.agentId.trim() : "";
      const entry = agentId ? customAgents.get(agentId) : null;
      if (!entry) {
        try {
          await fetchOpenCodeAgents({ ensure: false });
        } catch {}
        if (agentId && (officeToOc.has(agentId) || agentCache.some((a) => a.id === agentId))) {
          return resErr(
            id,
            "unsupported_method",
            `Built-in OpenCode agent ${agentId} cannot be updated from the office (it is defined by the OpenCode server).`
          );
        }
        return resErr(id, "not_found", `Agent ${agentId} not found`);
      }
      const entrySnapshot = { ...entry, instructedSessionKeys: [...(entry.instructedSessionKeys || [])] };
      if (typeof p.name === "string" && p.name.trim()) entry.name = p.name.trim();
      if (typeof p.role === "string") entry.role = p.role.trim();
      if (typeof p.title === "string") entry.title = p.title.trim();
      else if (typeof p.role === "string") entry.title = entry.role;
      if (typeof p.description === "string") entry.description = p.description.trim();
      if (typeof p.instructions === "string") entry.instructions = p.instructions;
      else if (typeof p.systemPrompt === "string") entry.instructions = p.systemPrompt;
      if (p.avatarSeed !== undefined) entry.avatarSeed = p.avatarSeed;
      const nextInstructions =
        typeof p.instructions === "string"
          ? p.instructions
          : typeof p.systemPrompt === "string"
            ? p.systemPrompt
            : null;
      if (nextInstructions !== null && nextInstructions !== entrySnapshot.instructions) {
        entry.instructedSessionKeys = [];
      }
      if (!saveCustomAgentsToDisk()) {
        for (const key of Object.keys(entry)) {
          if (!(key in entrySnapshot)) delete entry[key];
        }
        Object.assign(entry, entrySnapshot);
        return resErr(id, "internal_error", "Could not persist custom agent update");
      }
      return resOk(id, { ok: true, removedBindings: 0 });
    }

    case "agents.delete": {
      loadCustomAgentsFromDisk();
      const agentId = typeof p.agentId === "string" ? p.agentId.trim() : "";
      if (agentId && customAgents.has(agentId)) {
        const deletedEntry = customAgents.get(agentId);
        customAgents.delete(agentId);
        if (!saveCustomAgentsToDisk()) {
          customAgents.set(agentId, deletedEntry);
          return resErr(id, "internal_error", "Could not persist custom agent deletion");
        }
        removeCustomAgentWorkspaceDir(agentId);
        loadRegistryFromDisk();
        const key = sessionKeyFor(agentId);
        if (sessionsRegistry.delete(key)) saveRegistryToDisk();
        loadSessionSettingsFromDisk();
        if (sessionSettings.delete(key)) saveSessionSettingsToDisk();
        return resOk(id, { ok: true, removedBindings: 0 });
      }
      try {
        await fetchOpenCodeAgents({ ensure: false });
      } catch {}
      if (agentId && (officeToOc.has(agentId) || agentCache.some((a) => a.id === agentId))) {
        return resErr(
          id,
          "unsupported_method",
          `Built-in OpenCode agent ${agentId} cannot be deleted from the office (it is defined by the OpenCode server).`
        );
      }
      return resErr(id, "not_found", `Agent ${agentId} not found`);
    }

    case "agents.files.get": {
      const agentId =
        typeof p.agentId === "string" && p.agentId.trim() ? p.agentId.trim() : defaultOfficeAgentId();
      try {
        const resolved = await resolveAgentWorkspaceForFiles(agentId);
        if (!resolved) return resErr(id, "not_found", `Agent ${agentId} not found`);
        const target = resolveWorkspaceFilePath(resolved.workspace, typeof p.name === "string" ? p.name : "");
        if (!fs.existsSync(target)) return resOk(id, { file: { missing: true } });
        const stat = fs.statSync(target);
        if (!stat.isFile()) {
          return resErr(id, "invalid_params", `Refusing to read a non-file path: ${String(p.name)}`);
        }
        if (stat.size > MAX_AGENT_FILE_BYTES) {
          return resErr(
            id,
            "invalid_params",
            `Agent file exceeds the ${MAX_AGENT_FILE_BYTES}-byte cap: ${String(p.name)}`
          );
        }
        return resOk(id, { file: { content: fs.readFileSync(target, "utf8") } });
      } catch (err) {
        return fileHandlerError(id, err);
      }
    }

    case "agents.files.set": {
      const agentId =
        typeof p.agentId === "string" && p.agentId.trim() ? p.agentId.trim() : defaultOfficeAgentId();
      try {
        const resolved = await resolveAgentWorkspaceForFiles(agentId);
        if (!resolved) return resErr(id, "not_found", `Agent ${agentId} not found`);
        const target = resolveWorkspaceFilePath(resolved.workspace, typeof p.name === "string" ? p.name : "");
        const content = typeof p.content === "string" ? p.content : "";
        if (Buffer.byteLength(content, "utf8") > MAX_AGENT_FILE_BYTES) {
          return resErr(
            id,
            "invalid_params",
            `Agent file exceeds the ${MAX_AGENT_FILE_BYTES}-byte cap: ${String(p.name)}`
          );
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, "utf8");
        return resOk(id, {});
      } catch (err) {
        return fileHandlerError(id, err);
      }
    }

    case "sessions.list": {
      try {
        const agents = mergedAgentsList(await fetchOpenCodeAgents());
        loadRegistryFromDisk();
        let fallbackModel = "";
        let fallbackProvider = "opencode";
        try {
          const models = await fetchOpenCodeModels();
          if (models[0]) {
            fallbackModel = models[0].id;
            fallbackProvider = models[0].provider || fallbackProvider;
          }
        } catch {}
        loadSessionSettingsFromDisk();
        const sessions = agents.map((agent) => {
          const key = sessionKeyFor(agent.id);
          const entry = sessionsRegistry.get(key);
          const settings = sessionSettings.get(key) || {};
          const bareModel = settings.model
            ? bareStoredModel(settings.model, settings.modelProvider)
            : fallbackModel;
          return {
            key,
            agentId: agent.id,
            updatedAt: entry?.updatedAt ?? null,
            displayName: "Main",
            origin: { label: agent.name, provider: "opencode" },
            model: bareModel,
            modelProvider: settings.model
              ? storedModelProvider(settings.model, settings.modelProvider) || fallbackProvider
              : fallbackProvider,
            ...(typeof settings.thinkingLevel === "string" && settings.thinkingLevel
              ? { thinkingLevel: settings.thinkingLevel }
              : {}),
          };
        });
        return resOk(id, { sessions });
      } catch (err) {
        return resErr(id, "internal_error", sanitizeUpstreamError(err));
      }
    }

    case "sessions.preview": {
      const keys = Array.isArray(p.keys) ? p.keys : [];
      const limit = typeof p.limit === "number" ? p.limit : 8;
      const maxChars = typeof p.maxChars === "number" ? p.maxChars : 240;
      for (const key of keys) {
        if (!isWellFormedSessionKey(key)) {
          return resErr(id, "not_found", `Malformed session key: ${String(key)}`);
        }
      }
      loadRegistryFromDisk();
      loadSessionSettingsFromDisk();
      const previews = [];
      for (const key of keys) {
        const entry = sessionsRegistry.get(key);
        const settingsEntry = sessionSettings.get(key);
        const settingsModel = settingsEntry?.model;
        let settingsModelField = {};
        if (typeof settingsModel === "string" && settingsModel) {
          const bare = bareStoredModel(settingsModel, settingsEntry?.modelProvider);
          const provider = storedModelProvider(settingsModel, settingsEntry?.modelProvider);
          settingsModelField = { model: provider ? `${provider}/${bare}` : bare };
        }
        if (typeof settingsEntry?.thinkingLevel === "string" && settingsEntry.thinkingLevel) {
          settingsModelField = {
            ...settingsModelField,
            thinkingLevel: settingsEntry.thinkingLevel,
          };
        }
        if (!entry) {
          previews.push({ key, status: "empty", items: [], ...settingsModelField });
          continue;
        }
        let raw;
        try {
          raw = await fetchOpenCodeMessages(entry.opencodeSessionId);
        } catch (err) {
          return resErr(id, "internal_error", sanitizeUpstreamError(err));
        }
        const history = mapOpenCodeMessages(raw);
        // Current session model for the UI: the office-side settings model
        // wins; otherwise derive it from the latest assistant message's
        // OpenCode model ref (raw messages are newest-first).
        let modelField = settingsModelField;
        if (!modelField.model) {
          const assistantWithModel = raw.find(
            (m) => m && m.type === "assistant" && m.model && (typeof m.model === "string" || m.model.id)
          );
          if (assistantWithModel) {
            const ref = assistantWithModel.model;
            const modelString =
              typeof ref === "string" ? ref : ref.providerID ? `${ref.providerID}/${ref.id}` : ref.id;
            if (modelString) modelField = { model: modelString };
          }
        }
        if (history.length === 0) {
          previews.push({ key, status: "empty", items: [], ...modelField });
        } else {
          const items = history.slice(-limit).map((msg) => ({
            role: msg.role === "assistant" ? "assistant" : "user",
            text: String(msg.content || "").slice(0, maxChars),
            timestamp: Date.now(),
          }));
          previews.push({ key, status: "ok", items, ...modelField });
        }
      }
      return resOk(id, { ts: Date.now(), previews });
    }

    case "sessions.patch": {
      if (p.key !== undefined && !isWellFormedSessionKey(p.key)) {
        return resErr(id, "not_found", `Malformed session key: ${String(p.key)}`);
      }
      const key = typeof p.key === "string" ? p.key : sessionKeyFor(defaultOfficeAgentId());
      const hasModel = p.model !== undefined;
      let modelRef = null;
      if (hasModel) {
        if (typeof p.model !== "string" || !p.model.trim()) {
          return resErr(id, "not_found", "Model could not be resolved to a provider: (empty)");
        }
        modelRef = await resolveModelRef(p.model);
        // CR-10 extended (2026-12-12): a model on a provider that is not
        // configured on this instance also resolves to null and lands here.
        if (!modelRef || !modelRef.providerID) {
          return resErr(id, "not_found", `Model could not be resolved to a provider: ${String(p.model).slice(0, 120)}`);
        }
        // Exclusive firm model: a configured, resolvable firm model is the
        // only model sessions may switch to.
        const firmModel = readFirmModelSetting();
        if (firmModel) {
          const firmRef = await resolveFirmModelRef(firmModel).catch(() => null);
          if (
            firmRef &&
            (firmRef.providerID !== modelRef.providerID || firmRef.id !== modelRef.id)
          ) {
            return resErr(
              id,
              "not_found",
              `Firm model policy: only ${firmRef.providerID}/${firmRef.id} is available`,
            );
          }
        }
      }

      loadRegistryFromDisk();
      loadSessionSettingsFromDisk();
      const current = sessionSettings.get(key) || {};
      const hasThinking = p.thinkingLevel !== undefined;
      const normalizedThinking =
        typeof p.thinkingLevel === "string" && p.thinkingLevel.trim()
          ? p.thinkingLevel.trim()
          : null;
      // Target model for the effort: the newly patched model wins, else the
      // stored per-session model. Efforts are per-model OpenCode variants.
      let targetRef = modelRef;
      if (!targetRef && current.model) {
        targetRef = {
          providerID: storedModelProvider(current.model, current.modelProvider) || undefined,
          id: bareStoredModel(current.model, current.modelProvider),
        };
      }
      let effortConfirmed = false;
      if (hasThinking && normalizedThinking && targetRef?.id) {
        const catalog = await fetchOpenCodeModels().catch(() => null);
        const hit = catalog?.find((m) =>
          targetRef.providerID ? m.provider === targetRef.providerID && m.id === targetRef.id : m.id === targetRef.id,
        );
        // Strict only when the model reports efforts at all: an effort it
        // does not list is rejected. Variant-less models/catalogs stay
        // lenient (stored but never applied upstream).
        if (hit && (hit.variants || []).length > 0 && !hit.variants.includes(normalizedThinking)) {
          return resErr(
            id,
            "not_found",
            `Reasoning effort ${normalizedThinking} is not available for model ${targetRef.id}`,
          );
        }
        effortConfirmed = Boolean(hit && (hit.variants || []).includes(normalizedThinking));
      }
      const effectiveRef = targetRef
        ? { ...targetRef, ...(normalizedThinking && effortConfirmed ? { variant: normalizedThinking } : {}) }
        : null;
      const entry = sessionsRegistry.get(key);
      if (entry && effectiveRef && (hasModel || hasThinking)) {
        try {
          await ocFetch(`/api/session/${encodeURIComponent(entry.opencodeSessionId)}/model`, {
            method: "POST",
            body: { model: effectiveRef },
          });
          entry.modelSignature = modelRefSignature(effectiveRef);
          saveRegistryToDisk();
        } catch (err) {
          return resErr(id, "internal_error", sanitizeUpstreamError(err));
        }
      }

      const next = { ...current };
      if (hasModel) {
        next.model = modelRef.id;
        next.modelProvider = modelRef.providerID;
      }
      if (hasThinking) next.thinkingLevel = normalizedThinking;
      sessionSettings.set(key, next);
      saveSessionSettingsToDisk();

      const resolvedProvider = storedModelProvider(next.model, next.modelProvider);
      const resolvedModel = bareStoredModel(typeof next.model === "string" ? next.model : "", next.modelProvider);
      return resOk(id, {
        ok: true,
        key,
        entry: { thinkingLevel: next.thinkingLevel },
        resolved: { model: resolvedModel, modelProvider: resolvedProvider },
      });
    }

    case "sessions.reset": {
      if (p.key !== undefined && !isWellFormedSessionKey(p.key)) {
        return resErr(id, "not_found", `Malformed session key: ${String(p.key)}`);
      }
      const key = typeof p.key === "string" ? p.key : sessionKeyFor(defaultOfficeAgentId());
      loadRegistryFromDisk();
      const entry = sessionsRegistry.get(key);
      if (entry) {
        try {
          await ocFetch(`/api/session/${encodeURIComponent(entry.opencodeSessionId)}`, { method: "DELETE" });
        } catch (err) {
          return resErr(id, "internal_error", sanitizeUpstreamError(err));
        }
        sessionsRegistry.delete(key);
        saveRegistryToDisk();
      }
      loadCustomAgentsFromDisk();
      const resetOfficeId = officeAgentIdFromSessionKey(key);
      const resetCustomEntry = resetOfficeId ? customAgents.get(resetOfficeId) : null;
      if (resetCustomEntry && resetCustomEntry.instructedSessionKeys.includes(key)) {
        const priorKeys = [...resetCustomEntry.instructedSessionKeys];
        resetCustomEntry.instructedSessionKeys = resetCustomEntry.instructedSessionKeys.filter((k) => k !== key);
        if (!saveCustomAgentsToDisk()) {
          resetCustomEntry.instructedSessionKeys = priorKeys;
          return resErr(id, "internal_error", "Could not persist custom agent session reset");
        }
      }
      loadSessionSettingsFromDisk();
      if (sessionSettings.delete(key)) saveSessionSettingsToDisk();
      return resOk(id, { ok: true });
    }

    case "chat.send": {
      const requestedRunId =
        typeof p.idempotencyKey === "string" && p.idempotencyKey.trim()
          ? p.idempotencyKey.trim()
          : typeof p.runId === "string" && p.runId.trim()
            ? p.runId.trim()
            : null;
      if (!isWellFormedSessionKey(p.sessionKey)) {
        const earlyRunId = requestedRunId || randomId();
        sendEvent({
          type: "event",
          event: "chat",
          seq: 0,
          payload: {
            runId: earlyRunId,
            sessionKey: typeof p.sessionKey === "string" ? p.sessionKey : "",
            state: "error",
            errorMessage: `Malformed session key: ${String(p.sessionKey)}`,
          },
        });
        return resErr(id, "not_found", `Malformed session key: ${String(p.sessionKey)}`);
      }
      const sessionKey = p.sessionKey;
      const officeAgentId = officeAgentIdFromSessionKey(sessionKey);
      if (requestedRunId && activeRuns.has(requestedRunId)) {
        return resOk(id, { status: "started", runId: requestedRunId });
      }
      const message = typeof p.message === "string" ? p.message.trim() : String(p.message || "").trim();
      const runId = requestedRunId || randomId();
      if (!message) return resOk(id, { status: "no-op", runId });

      let aborted = false;
      let abortPromise = null;
      let opencodeSessionIdForAbort = null;
      const handle = {
        runId,
        sessionKey,
        agentId: officeAgentId,
        abort() {
          if (abortPromise) return abortPromise;
          aborted = true;
          abortPromise = (async () => {
            loadRegistryFromDisk();
            const sid = opencodeSessionIdForAbort || sessionsRegistry.get(sessionKey)?.opencodeSessionId;
            if (!sid) return true;
            try {
              await ocFetch(`/api/session/${encodeURIComponent(sid)}/interrupt`, {
                method: "POST",
                body: {},
                timeoutMs: 5000,
              });
              return true;
            } catch {
              return false;
            }
          })();
          return abortPromise;
        },
      };
      activeRuns.set(runId, handle);

      const runOnce = async () => {
        let seq = 0;
        const emitChat = (state, extra) => {
          sendEvent({
            type: "event",
            event: "chat",
            seq: seq++,
            payload: { runId, sessionKey, state, ...extra },
          });
        };
        try {
          await ensureOpenCodeServer();
          loadCustomAgentsFromDisk();
          const customEntry = customAgents.get(officeAgentId) || null;
          try {
            await fetchOpenCodeAgents({ ensure: false });
          } catch {
            if (!ocToOffice.size && !customEntry) throw new Error("OpenCode agent directory unavailable");
          }
          if (aborted) {
            emitChat("aborted", {});
            return;
          }
          let opencodeAgentId = officeToOc.get(officeAgentId);
          if (!opencodeAgentId && customEntry) opencodeAgentId = DEFAULT_AGENT_OC_ID;
          if (!opencodeAgentId) {
            emitChat("error", { errorMessage: `Agent ${officeAgentId} not found` });
            return;
          }
          loadSessionSettingsFromDisk();
          const settings = sessionSettings.get(sessionKey) || {};
          let modelRef = null;
          // Exclusive firm model: when a firm model is configured and
          // resolvable, every session uses it (supersedes the earlier
          // explicit-settings-model-wins precedence). A stored per-session
          // model is only a fallback for when no firm model is configured
          // or the firm ref cannot be resolved right now.
          const firmModel = readFirmModelSetting();
          if (firmModel) {
            modelRef = await resolveFirmModelRef(firmModel).catch(() => null);
          }
          if (!modelRef && settings.model) {
            const bareSettingsModel = bareStoredModel(settings.model, settings.modelProvider);
            const qualifiedSettingsModel = settings.modelProvider
              ? `${settings.modelProvider}/${bareSettingsModel}`
              : settings.model;
            modelRef = await resolveModelRef(qualifiedSettingsModel);
            // Unresolvable UI-selected model, or one on a provider that is
            // not configured on this instance: proceed silently with the
            // OpenCode server default (modelRef stays null, so no
            // session-create model is claimed/applied) instead of
            // fabricating a ref or surfacing that provider's connect error.
          }
          if (aborted) {
            emitChat("aborted", {});
            return;
          }
          // Reasoning effort is a per-model OpenCode variant: apply the
          // stored effort only when the resolved model actually offers it.
          if (modelRef && typeof settings.thinkingLevel === "string" && settings.thinkingLevel.trim()) {
            const effort = settings.thinkingLevel.trim();
            const catalog = await fetchOpenCodeModels().catch(() => null);
            const hit = catalog?.find(
              (m) => m.provider === modelRef.providerID && m.id === modelRef.id,
            );
            if (hit && (hit.variants || []).includes(effort)) {
              modelRef = { ...modelRef, variant: effort };
            }
          }
          let opencodeSessionId = await ensureOpenCodeSession({
            sessionKey,
            officeAgentId,
            opencodeAgentId,
            modelRef,
          });
          opencodeSessionIdForAbort = opencodeSessionId;
          if (aborted) {
            emitChat("aborted", {});
            return;
          }
          let snapshotAssistantId = null;
          try {
            const before = await fetchOpenCodeMessages(opencodeSessionId, 50);
            snapshotAssistantId = before.find((m) => m && m.type === "assistant")?.id ?? null;
          } catch {
            snapshotAssistantId = null;
          }
          if (aborted) {
            emitChat("aborted", {});
            return;
          }
          let textToSend = message;
          let instructionsPrefixed = false;
          const customInstructions =
            customEntry && typeof customEntry.instructions === "string" ? customEntry.instructions : "";
          if (
            customEntry &&
            customInstructions.trim() &&
            !customEntry.instructedSessionKeys.includes(sessionKey)
          ) {
            textToSend = `[Custom agent instructions]\n${customInstructions}\n\n---\n${message}`;
            instructionsPrefixed = true;
          }
          const prompt = () =>
            ocFetch(`/api/session/${encodeURIComponent(opencodeSessionId)}/prompt`, {
              method: "POST",
              body: { text: textToSend },
            });
          try {
            await prompt();
          } catch (err) {
            if (err && err.status === 404) {
              sessionsRegistry.delete(sessionKey);
              saveRegistryToDisk();
              opencodeSessionId = await ensureOpenCodeSession({
                sessionKey,
                officeAgentId,
                opencodeAgentId,
                modelRef,
              });
              opencodeSessionIdForAbort = opencodeSessionId;
              snapshotAssistantId = null;
              if (aborted) {
                emitChat("aborted", {});
                return;
              }
              if (customEntry && customInstructions.trim()) {
                // The recreated session has never seen the instructions.
                textToSend = `[Custom agent instructions]\n${customInstructions}\n\n---\n${message}`;
                instructionsPrefixed = true;
              }
              await prompt();
            } else {
              throw err;
            }
          }
          if (instructionsPrefixed && customEntry) {
            const alreadyMarked = customEntry.instructedSessionKeys.includes(sessionKey);
            if (!alreadyMarked) {
              customEntry.instructedSessionKeys.push(sessionKey);
            }
            if (!saveCustomAgentsToDisk()) {
              if (!alreadyMarked) {
                customEntry.instructedSessionKeys = customEntry.instructedSessionKeys.filter((k) => k !== sessionKey);
              }
              throw new Error("Could not persist custom agent instructions");
            }
          }
          if (aborted) {
            emitChat("aborted", {});
            return;
          }
          try {
            await ocFetch(`/api/experimental/session/${encodeURIComponent(opencodeSessionId)}/wait`, {
              method: "POST",
              body: {},
              timeoutMs: 180000,
            });
          } catch (waitErr) {
            if (aborted) {
              emitChat("aborted", {});
              return;
            }
            throw waitErr;
          }
          if (aborted) {
            emitChat("aborted", {});
            return;
          }
          const raw = await fetchOpenCodeMessages(opencodeSessionId, 50);
          const latestAssistant = raw.find((m) => m && m.type === "assistant");
          const reply = latestAssistant ? textFromParts(latestAssistant.content) : "";
          const failure =
            latestAssistant?.error || latestAssistant?.finish === "error"
              ? latestAssistant?.error
              : raw.find((m) => m && m.type === "idle" && m.error)?.error;
          if (!latestAssistant || latestAssistant.id === snapshotAssistantId) {
            emitChat("error", { errorMessage: "OpenCode agent produced no new reply (stale or missing assistant message)" });
            return;
          }
          if (!reply && failure) {
            emitChat("error", {
              errorMessage:
                typeof failure.message === "string" ? failure.message.slice(0, 300) : "OpenCode agent run failed",
            });
            return;
          }
          if (!reply) {
            emitChat("error", { errorMessage: "OpenCode agent produced no reply text" });
            return;
          }
          loadRegistryFromDisk();
          const entry = sessionsRegistry.get(sessionKey);
          if (entry) {
            entry.updatedAt = Date.now();
            saveRegistryToDisk();
          }
          emitChat("delta", { message: { role: "assistant", content: reply } });
          emitChat("final", { stopReason: "end_turn", message: { role: "assistant", content: reply } });
          sendEvent({
            type: "event",
            event: "presence",
            seq: seq++,
            payload: {
              sessions: {
                recent: [{ key: sessionKey, updatedAt: Date.now() }],
                byAgent: [{ agentId: officeAgentId, recent: [{ key: sessionKey, updatedAt: Date.now() }] }],
              },
            },
          });
        } catch (err) {
          if (!aborted) emitChat("error", { errorMessage: sanitizeUpstreamError(err) || "OpenCode send failed" });
          else emitChat("aborted", {});
        } finally {
          activeRuns.delete(runId);
        }
      };

      const previous = sessionSendChains.get(sessionKey) || Promise.resolve();
      const execution = previous.catch(() => {}).then(runOnce);
      sessionSendChains.set(sessionKey, execution);
      execution
        .finally(() => {
          if (sessionSendChains.get(sessionKey) === execution) sessionSendChains.delete(sessionKey);
        })
        .catch(() => {});

      return resOk(id, { status: "started", runId });
    }
    case "chat.abort": {
      const runId = typeof p.runId === "string" ? p.runId.trim() : "";
      const sessionKey = typeof p.sessionKey === "string" ? p.sessionKey.trim() : "";
      if (!runId && sessionKey && !isWellFormedSessionKey(sessionKey)) {
        return resErr(id, "not_found", `Malformed session key: ${sessionKey}`);
      }
      const targets = [];
      if (runId) {
        const handle = activeRuns.get(runId);
        if (handle) targets.push(handle);
      } else if (sessionKey) {
        for (const handle of activeRuns.values()) {
          if (handle.sessionKey === sessionKey) targets.push(handle);
        }
      }
      let abortedCount = 0;
      let failedCount = 0;
      for (const handle of targets) {
        const acked = await handle.abort();
        activeRuns.delete(handle.runId);
        if (acked) abortedCount += 1;
        else failedCount += 1;
      }
      if (failedCount > 0 && abortedCount === 0) {
        return resErr(id, "internal_error", "OpenCode interrupt was not acknowledged");
      }
      return resOk(id, { ok: true, aborted: abortedCount });
    }

    case "chat.history": {
      if (p.sessionKey !== undefined && !isWellFormedSessionKey(p.sessionKey)) {
        return resErr(id, "not_found", `Malformed session key: ${String(p.sessionKey)}`);
      }
      const sessionKey = typeof p.sessionKey === "string" ? p.sessionKey : sessionKeyFor(defaultOfficeAgentId());
      loadRegistryFromDisk();
      const entry = sessionsRegistry.get(sessionKey);
      if (!entry) return resOk(id, { sessionKey, messages: [] });
      try {
        const raw = await fetchOpenCodeMessages(entry.opencodeSessionId);
        return resOk(id, { sessionKey, messages: mapOpenCodeMessages(raw) });
      } catch (err) {
        return resErr(id, "internal_error", sanitizeUpstreamError(err));
      }
    }

    case "agent.wait": {
      const runId = typeof p.runId === "string" ? p.runId : "";
      const timeoutMs = typeof p.timeoutMs === "number" ? p.timeoutMs : 30000;
      const start = Date.now();
      while (activeRuns.has(runId) && Date.now() - start < timeoutMs) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return resOk(id, { status: activeRuns.has(runId) ? "running" : "done" });
    }

    case "status": {
      loadRegistryFromDisk();
      loadCustomAgentsFromDisk();
      const recent = [...sessionsRegistry.entries()].map(([key, entry]) => ({
        key,
        updatedAt: entry.updatedAt ?? Date.now(),
      }));
      const agentIds = [
        ...new Set([
          ...agentCache.map((a) => a.id),
          ...customAgents.keys(),
          ...[...sessionsRegistry.values()].map((e) => e.officeAgentId).filter(Boolean),
        ]),
      ];
      return resOk(id, {
        sessions: {
          recent,
          byAgent: agentIds.map((agentId) => ({
            agentId,
            recent: recent.filter((entry) => entry.key.includes(`:${agentId}:`)),
          })),
        },
      });
    }

    case "config.get": {
      const store = loadConfigStore();
      return resOk(id, {
        config: configView(store.data),
        file: store.data,
        hash: store.hash,
        exists: store.exists,
        path: configFilePath(),
      });
    }

    case "config.set": {
      let next;
      try {
        next = parseConfigObjectParam(p, "config.set");
      } catch (err) {
        return resErr(id, "invalid_params", sanitizeUpstreamError(err));
      }
      const store = loadConfigStore();
      if (typeof p.baseHash === "string" && p.baseHash && p.baseHash !== store.hash) {
        return resErr(id, "conflict", "config changed since last load; re-run config.get and retry");
      }
      let hash;
      try {
        hash = saveConfigStore(next);
      } catch (err) {
        return resErr(id, "internal_error", sanitizeUpstreamError(err));
      }
      return resOk(id, {
        hash,
        exists: true,
        path: configFilePath(),
        config: configView(next),
        file: next,
      });
    }

    case "config.patch": {
      let patch;
      try {
        patch = parseConfigObjectParam(p, "config.patch");
      } catch (err) {
        return resErr(id, "invalid_params", sanitizeUpstreamError(err));
      }
      const store = loadConfigStore();
      if (typeof p.baseHash === "string" && p.baseHash && p.baseHash !== store.hash) {
        return resErr(id, "conflict", "config changed since last load; re-run config.get and retry");
      }
      const next = { ...store.data };
      for (const [patchKey, patchValue] of Object.entries(patch)) {
        if (patchValue === null) delete next[patchKey];
        else next[patchKey] = patchValue;
      }
      let hash;
      try {
        hash = saveConfigStore(next);
      } catch (err) {
        return resErr(id, "internal_error", sanitizeUpstreamError(err));
      }
      return resOk(id, {
        hash,
        exists: true,
        path: configFilePath(),
        config: configView(next),
        file: next,
      });
    }

    case "models.list": {
      try {
        const models = await fetchOpenCodeModels();
        return resOk(id, { models: models.map((m) => ({ id: m.id, name: m.name, provider: m.provider, variants: m.variants || [], reasoning: Boolean(m.reasoning) })) });
      } catch (err) {
        return resErr(id, "internal_error", sanitizeUpstreamError(err));
      }
    }

    case "skills.status": {
      try {
        await ensureOpenCodeServer();
        const data = await ocFetch("/api/skill");
        const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
        const skills = raw
          .filter((s) => s && typeof s === "object")
          .map((s) => {
            // OpenCode /api/skill items have no guaranteed name field;
            // fall back name -> title -> id (demo shape: name/status/
            // version, plus skillKey derived from the resolved name so
            // the UI marketplace never sees a missing skillKey).
            const name =
              [s.name, s.title, s.id]
                .map((v) => (typeof v === "string" ? v.trim() : ""))
                .find((v) => v.length > 0) ?? "";
            if (!name) return null;
            return {
              name,
              skillKey: name,
              status: "installed",
              ...(typeof s.description === "string" && s.description.trim()
                ? { description: s.description }
                : {}),
              ...(typeof s.version === "string" ? { version: s.version } : {}),
            };
          })
          .filter((s) => s !== null);
        return resOk(id, { skills });
      } catch (err) {
        return resErr(id, "internal_error", sanitizeUpstreamError(err));
      }
    }

    case "exec.approvals.get":
      // OpenCode v1 has no exec-approvals store and no pending approvals
      // surface here: return the demo-shaped empty payload (same fields)
      // so fleet hydration does not log a load failure on every connect.
      // exec.approvals.set / exec.approval.resolve remain
      // unsupported_method below (never fake success).
      return resOk(id, {
        path: "",
        exists: true,
        hash: "opencode-approvals",
        file: { version: 1, defaults: { security: "full", ask: "off", autoAllowSkills: true }, agents: {} },
      });

    default:
      return resErr(id, "unsupported_method", `OpenCode runtime does not support ${method}.`);
  }
}

async function buildHelloOk() {
  let agents = [];
  try {
    agents = mergedAgentsList(await fetchOpenCodeAgents({ ensure: false }));
  } catch {
    try {
      agents = mergedAgentsList([]);
    } catch {
      agents = [];
    }
  }
  const defaultId = ocToOffice.get(DEFAULT_AGENT_OC_ID) || agents[0]?.id || DEFAULT_AGENT_OC_ID;
  return {
    type: "hello-ok",
    protocol: 3,
    adapterType: "opencode",
    adapterName: "opencode",
    features: {
      methods: [...IMPLEMENTED_METHODS],
      events: ["chat", "presence"],
    },
    snapshot: {
      health: {
        agents: agents.map((agent) => ({
          agentId: agent.id,
          name: agent.name,
          isDefault: agent.id === defaultId,
        })),
        defaultAgentId: defaultId,
      },
      sessionDefaults: { mainKey: MAIN_KEY },
    },
    auth: { role: "operator", scopes: ["operator.admin"] },
    policy: { tickIntervalMs: 30000 },
  };
}

// ---------------------------------------------------------------------------
// WebSocket server
// ---------------------------------------------------------------------------

async function startAdapter() {
  // CR-11: .env loading happens only on this startup path.
  applyRuntimeEnv();
  loadRegistryFromDisk();
  loadCustomAgentsFromDisk();

  const killAndExit = () => {
    const settled = killServerChild();
    if (settled && typeof settled.then === "function") settled.finally(() => process.exit(0)).catch(() => process.exit(0));
    else process.exit(0);
  };
  process.on("SIGINT", killAndExit);
  process.on("SIGTERM", killAndExit);
  process.on("exit", killServerChild);

  try {
    await ensureOpenCodeServer();
  } catch (err) {
    console.warn("[opencode-adapter] OpenCode server probe failed at startup:", sanitizeUpstreamError(err));
  }

  const httpServer = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("Hermes3D OpenCode Gateway Adapter\n");
  });

  const wss = new WebSocketServer({
    server: httpServer,
    verifyClient: (info, cb) => {
      if (isAllowedWsOrigin(info.origin)) cb(true);
      else cb(false, 403, "Forbidden origin");
    },
  });
  wss.on("error", (err) => {
    if (err.code !== "EADDRINUSE") console.error("[opencode-adapter] Server error:", sanitizeUpstreamError(err));
  });

  wss.on("connection", (ws) => {
    let connected = false;
    let globalSeq = 0;

    const send = (frame) => {
      if (ws.readyState !== ws.OPEN) return;
      try {
        ws.send(JSON.stringify(frame));
      } catch (err) {
        console.error("[opencode-adapter] send error:", sanitizeUpstreamError(err));
      }
    };

    const sendEventFn = (frame) => {
      if (frame.type === "event" && typeof frame.seq !== "number") {
        frame.seq = globalSeq++;
      }
      send(frame);
    };

    send({ type: "event", event: "connect.challenge", payload: { nonce: randomId() } });

    ws.on("message", async (raw) => {
      let frame;
      try {
        frame = JSON.parse(raw.toString("utf8"));
      } catch {
        return;
      }
      if (!frame || typeof frame !== "object" || frame.type !== "req") return;
      const { id, method, params } = frame;
      if (typeof id !== "string" || typeof method !== "string") return;

      if (method === "connect") {
        connected = true;
        send({ type: "res", id, ok: true, payload: await buildHelloOk() });
        return;
      }

      if (!connected) {
        send(resErr(id, "not_connected", "Send connect first."));
        return;
      }

      try {
        send(await handleMethod(method, params, id, sendEventFn));
      } catch (error) {
        send(resErr(id, "internal_error", sanitizeUpstreamError(error) || "Internal error"));
      }
    });

    ws.on("error", (err) => {
      console.error("[opencode-adapter] WebSocket error:", sanitizeUpstreamError(err));
    });
  });

  httpServer.listen(ADAPTER_PORT, "127.0.0.1", () => {
    console.log(`[opencode-adapter] Listening on ws://localhost:${ADAPTER_PORT}`);
    console.log(`[opencode-adapter] Forwarding to OpenCode server at ${serverBaseUrl()}`);
    console.log("[opencode-adapter] Connect Hermes3D Studio with the OpenCode backend profile to this URL.");
  });

  httpServer.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error(`[opencode-adapter] Port ${ADAPTER_PORT} in use. Set OPENCODE_ADAPTER_PORT to change it.`);
    } else {
      console.error("[opencode-adapter] Server error:", sanitizeUpstreamError(err));
    }
    killServerChild();
    process.exit(1);
  });
}

if (require.main === module) {
  startAdapter();
}

module.exports = {
  handleMethod,
  startAdapter,
  buildHelloOk,
  _setFetchImplForTests,
  _resetStateForTests,
  _internals: {
    ocFetch,
    sessionsFilePath,
    sessionSettingsFilePath,
    agentsFilePath,
    configFilePath,
    customAgentsDir,
    customAgentWorkspace,
    isLoopbackHostname,
    isAllowedWsOrigin,
    isWellFormedSessionKey,
    quoteWindowsArg,
    assertNoShellMetachars,
    resolveOpenCodeBinary,
    buildSpawnCommand,
    shouldSendBasicAuth,
    getConfiguredProviders,
    resolveModelRef,
    filterModelsToConfigured,
    resolveWorkspaceFilePath,
    resolveAgentWorkspaceForFiles,
    saveCustomAgentsToDisk,
    removeCustomAgentWorkspaceDir,
    realpathNearestExisting,
    bareStoredModel,
    storedModelProvider,
  },
};