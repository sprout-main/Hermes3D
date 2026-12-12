# OpenCode Gateway Adapter

`server/opencode-adapter.js` lets Hermes3D Studio talk to a real OpenCode
server instead of the Hermes/demo gateway. It translates the Hermes3D
WebSocket gateway protocol (same shapes as `server/demo-gateway-adapter.js`)
to the OpenCode v2 HTTP API. It is a third adapter on the same port contract
— stop it and the hermes/demo adapters work unchanged.

## Architecture

```text
Hermes3D Studio (browser / Node gateway client)
  |  WS req/res + connect hello-ok (protocol 3)
  v
server/opencode-adapter.js  (npm run opencode-adapter, ws://localhost:18789)
  |  WS Origin check: absent Origin (Node clients) or http://localhost:*
     / http://127.0.0.1:* only; hello-ok scopes are operator.admin, so this
     adapter trusts localhost clients only — do not expose it further.
  |  HTTP Basic auth (user "opencode", only when a password env is set,
     and only over loopback HTTP or any HTTPS URL)
  v
OpenCode server v2  (default http://127.0.0.1:4096, autostarted if down)
  GET  /api/info            health probe
  GET  /api/agent           agent registry -> office agents
  POST /api/session         create session {agent, model?}
  POST /api/session/:id/prompt   queue user message {text}
  POST /api/experimental/session/:id/wait   block until agent idle (204)
  GET  /api/session/:id/message    newest-first messages -> chat.history / final reply
  POST /api/session/:id/interrupt  chat.abort
  POST /api/session/:id/model      sessions.patch model switch
  DELETE /api/session/:id          sessions.reset
  GET  /api/model           models.list catalog (settings stripped, never forwarded)
  GET  /api/provider        configured providers: activation "enabled" or a settings.apiKey
  GET  /api/credential      active integrations -> configured providers (values never forwarded)
  GET  /api/config          server default model + config providers/agent models (array root)
  GET  /api/skill           skills.status
```

Routes above were probed empirically against opencode v2.3.2
(`opencode serve --port 4097`, cwd this repo, clean XDG dirs, throwaway
password on that instance only). Non-`/api` paths return the web SPA HTML,
and `/api/health` is 404 — `/api/info` is the health route. Full probe notes
are in the header comment of `server/opencode-adapter.js`.

## models.list filtering (2026-12-12)

`models.list` forwards only models from providers configured on the connected
OpenCode instance (provider `activation: "enabled"` or a non-empty
`settings.apiKey`, an `active` `/api/credential`, a config `providers` key, an
agent-configured model provider, or the server default model's provider), and
pins the server default model (`/api/config` `info.model`, normalized to
`{providerID, model}`) first — the Studio combobox defaults to the first entry,
so an unfiltered catalog previously defaulted to an unconfigured provider that
then failed on connect. Discovery is cached 60s (single-flight); secret values
are never forwarded or logged, only provider ids are retained. If no
configured provider is discoverable but a default model is known, only the
default model's provider is offered; if neither is discoverable the full
catalog is returned. `resolveModelRef` applies the same set as defense in
depth: `chat.send` silently falls back to the server default for an
unconfigured-provider model, while `sessions.patch` returns `not_found` (CR-10).

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `OPENCODE_ADAPTER_PORT` | `18789` | WebSocket listen port (same default as the other adapters) |
| `OPENCODE_SERVER_URL` | `http://127.0.0.1:4096` | OpenCode server base URL |
| `OPENCODE_SERVER_AUTOSTART` | `true` | Spawn `opencode serve` when the server is unreachable (set `false`/`0`/`no`/`off` to disable) |
| `OPENCODE_BIN` | PATH lookup | Explicit opencode binary. Paths containing shell metacharacters (`& \| < > ^ % "` or newlines) are rejected. `.exe`/plain binaries spawn with `shell: false`; `.cmd`/`.bat` spawn via ComSpec with a quoted fixed command line; a `.ps1` shim spawns via `powershell -NoProfile -ExecutionPolicy Bypass -File`. PATH lookup prefers `.cmd`, then `.exe`, then `.ps1` |
| `OPENCODE_SERVER_PASSWORD` | _(unset)_ | Server Basic-auth password (username is always `opencode`). `OPENCODE_PASSWORD` is accepted as an alias. Never logged. The header is sent only over loopback HTTP or any HTTPS URL |
| `OPENCODE_ADAPTER_SESSIONS_FILE` | `~/.hermes/opencode-adapter-sessions.json` | Office sessionKey → OpenCode session registry persistence. Overrides not ending in `.json` are ignored with a warning |
| `OPENCODE_ADAPTER_AGENTS_FILE` | `~/.hermes/opencode-adapter-agents.json` | Custom office agents registry (`agents.create`/`update`/`delete`). Written atomically (temp + rename); a corrupt file is quarantined to `<file>.corrupt-<timestamp>` before starting empty |
| `OPENCODE_ADAPTER_CONFIG_FILE` | `~/.hermes/opencode-adapter-config.json` | Adapter-owned gateway config store backing `config.get`/`config.set`/`config.patch` (never the real OpenCode config). Same atomic-write + quarantine behaviour |
| `OPENCODE_ADAPTER_AGENTS_DIR` | `~/.hermes/opencode-agents` | Custom agent workspace root: each custom agent's files live in `<dir>/<officeId>/` (created on demand) |

Autostart is **loopback-only**: it spawns only when the
`OPENCODE_SERVER_URL` hostname is `127.0.0.1`, `localhost`, or `::1`
(brackets stripped); a non-loopback hostname refuses autostart. The URL
hostname is never concatenated unescaped into a shell string — the
binary is spawned `shell: false` (`.exe`), via ComSpec with quoted
fixed arguments (`.cmd`/`.bat`), or via `powershell -File` (`.ps1`).
Autostart spawns `opencode serve --port <port from OPENCODE_SERVER_URL>
--hostname <host>` with the adapter's cwd (so project agents in
`.opencode/agents` load), prefixes child output with `[opencode-server]`,
waits up to 45s requiring a non-empty agent signature stable across at
least 3 polls spanning at least 2s (a healthy `/api/info` at the deadline
also counts as ready), kills the child on readiness timeout/failure,
and kills the whole process tree on adapter SIGINT/SIGTERM/exit —
registered before the startup probe so a spawned child is never leaked.
On POSIX the child is spawned detached in its own process group and the
group gets SIGTERM, then SIGKILL after a grace period; on Windows the
tree is taken down with `taskkill /T`.

## Quickstart

1. Make sure an OpenCode server is reachable, or let the adapter start one:
   - Desktop already running (port 28894 in the current setup): point the
     adapter at it —
     `OPENCODE_SERVER_URL=http://127.0.0.1:28894 npm run opencode-adapter`
     (PowerShell: `$env:OPENCODE_SERVER_URL="http://127.0.0.1:28894"` first).
     If that server has a password configured, also set
     `OPENCODE_SERVER_PASSWORD` to the same value the server uses.
   - Or rely on autostart against the default `http://127.0.0.1:4096`:
     a missing server is spawned automatically (the server inherits the
     adapter's environment, including any password above, so Basic auth
     stays consistent). Models/providers come from your global OpenCode
     config (e.g. OmniRoute desktop config) — with no provider configured,
     agent runs fail with the provider's own error, surfaced as a chat
     `error` event.
2. `npm run dev` and open http://localhost:3000.
3. Connect Studio with the **OpenCode** backend profile to
   `ws://localhost:18789`. The hello-ok is `adapterType: "opencode"` with
   `adapterName: "opencode"` (Studio treats `opencode` as a first-class
   WebSocket gateway adapter type, like hermes/demo — never the custom HTTP
   runtime).

## Agents in the office

OpenCode slash ids (`strategy/product-manager`) are sanitized to office ids
(`strategy-product-manager`) because Studio session keys forbid colons in the
agent segment (`/^agent:([^:]+):/`) and slashes are unsafe as ids. The
adapter keeps the mapping both ways.

| OpenCode agent | Office agent |
|---|---|
| `build` (defaultId) | Avery (COO) — COO (Orchestrator) |
| `strategy/product-manager` | Sana (Strategy Lead) |
| `architecture/architect` | Mika (Lead Architect) |
| `agents/agent-architect` | Theo (Agents Lead) |
| `experience/experience-lead` | Lena (Experience Lead) |
| `verification/qa-lead` | Omar (Verification Lead) |
| `strategy/roadmap-analyst` | Ivy (Roadmap Analyst) |
| `architecture/platform-engineer` | Kai (Platform Engineer) |
| `agents/gateway-engineer` | Devi (Gateway Engineer) |
| `experience/threejs-engineer` | Rin (Three.js Engineer) |
| `experience/pixel-office-engineer` | Pax (Pixel Engineer) |
| `verification/code-reviewer` | Rhea (Code Reviewer) |
| `verification/test-engineer` | Tomas (Test Engineer) |
| `general` | General (Subagent) |
| `explore` | Explore (Scout) |

Hidden agents (`compaction`, `title`, `summary`) are filtered out. `plan`
is skipped in v1: it is a primary read-only planner with no firm charter,
and `build` is already the office COO entry point. Unmapped custom agents
still appear under their OpenCode name with a sanitized id. Each built-in
agent's `workspace` is the OpenCode server's project directory
(`location.directory` from `/api/agent`); custom office agents (below)
get their own workspace under `OPENCODE_ADAPTER_AGENTS_DIR`.

Department leads spawn members **inside OpenCode**: chat a lead (e.g. Theo)
in the office and ask it to delegate — the lead session's subagent tool
spawns the member session server-side.

### Custom office agents (PR45 equivalents, 2026-12-12)

`agents.create {name, role?, title?, description?, instructions?, avatarSeed?}`
creates a persisted office-only agent with a sanitized slug id (suffix
`-2`, `-3`… on collision with custom or built-in ids) in the agents
registry file above. `agents.list` merges built-in mapped agents with the
persisted customs (built-ins win id collisions). `agents.update` patches
`name`/`role`/`title`/`description`/`instructions` on customs only;
`agents.delete` removes customs (and their office session). Built-in
OpenCode agents cannot be updated or deleted from the office — both return
`unsupported_method` (they are defined by the OpenCode server); unknown ids
return `not_found`.

Custom agents have no OpenCode agent definition, so chat routes them to the
OpenCode `build` agent (`POST /api/session {agent:"build", ...}` — the probed
session-create fields `{agent,title,model}` carry no system field). The
custom agent's `instructions` are prepended to the **first** message of a
session as `[Custom agent instructions]\n<instructions>\n\n---\n<text>`;
prefixed sessionKeys are persisted on the registry entry
(`instructedSessionKeys`) so restarts do not repeat the prefix, and
`sessions.reset` clears the mark for that key.

### Agent files and config store (PR45 equivalents)

`agents.files.get`/`agents.files.set` operate on **real files** sandboxed
to the agent workspace: built-ins use the OpenCode server's
`location.directory` (from `/api/agent`), customs use
`<OPENCODE_ADAPTER_AGENTS_DIR>/<officeId>/` (created on demand). Paths must
resolve inside the workspace — absolute paths and `..` escapes are refused
(`invalid_params`); text only, 256KB cap on read and write; parent
directories are created on set. Response shapes match the demo adapter:
`{file:{content}}` / `{file:{missing:true}}` on get, `{}` on set.

`config.get`/`config.set`/`config.patch` are backed by the adapter-owned
config store file (never the real OpenCode config, which this adapter must
not write). `config.get` returns `{path, exists, hash, file:{...stored}, config:{gateway…, opencode…, ...stored}}`
with a real SHA-256 slice of the store file. `config.set` replaces the store
(`{raw}` JSON string, `{config}`, or `{file}` payloads); `config.patch`
shallow-merges top-level keys (`null` deletes a key). Both honour
`baseHash`: a stale hash returns a conflict error telling the caller to
re-run `config.get` (the Studio retry contract).

**Deviations from upstream PR45** (`hermes-gateway-adapter.js`): no FS
tool-loop tools and no system-prompt assembly from profile files, `COMPANY.md`,
or workspace skills for OpenCode agents — OpenCode agents already carry their
own system prompts from `.opencode/agents` files and use OpenCode's native
file tools (sandboxed by the OpenCode server itself); the office file editor
uses `agents.files.*` only. PR45's debounced plain writes are also replaced
with the session-registry pattern (atomic temp+rename, corrupt quarantine).

## v1 limitations

- `agents.get`, `exec.approvals.set`, `exec.approval.resolve`, `cron.*`,
  `wake`, `tasks.list` return `unsupported_method` (never fake success).
  Implemented and advertised in hello `features.methods`: `agents.list`,
  `agents.create`, `agents.update`, `agents.delete`, `agents.files.get`,
  `agents.files.set`, `sessions.list`, `sessions.preview`,
  `sessions.patch`, `sessions.reset`, `chat.send`, `chat.abort`,
  `chat.history`, `agent.wait`, `status`, `config.get`, `config.set`,
  `config.patch`, `skills.status`, `models.list`, `exec.approvals.get`.
- `skills.status` maps each OpenCode `/api/skill` item with
  `name` = first non-empty of `name`/`title`/`id` (entries with none are
  skipped) and derives `skillKey` from that name, matching the demo entry
  shape (`name`, `status`, optional `version`/`description`). The Studio
  catalog also normalizes partial entries defensively (missing
  `skillKey`/`source`/`missing` never throws).
- `exec.approvals.get` returns the demo-shaped empty payload
  (`path: ""`, `exists: true`, `hash: "opencode-approvals"`,
  `file: { version: 1, defaults: { security: "full", ask: "off", autoAllowSkills: true }, agents: {} }`):
  OpenCode v1 has no approvals store or pending approvals here, so this is
  an honest empty snapshot, not fake state. `exec.approvals.set` and
  `exec.approval.resolve` remain `unsupported_method`.
- Chat is **sync-then-emit and serialized per session**: `chat.send`
  snapshots the latest assistant message id before `/prompt`, queues via
  `/prompt`, blocks on the experimental `/wait` (180s caller timeout;
  other upstream calls default to 30s and response bodies are capped at
  5 MiB), then requires a *new* assistant message (different id, non-empty
  text) before emitting one `chat` delta with the full text followed by
  `final` (plus `presence`) — a stale or missing reply is a `chat` `error`
  event, never a replayed/fake reply. Sends for the same sessionKey run
  strictly one at a time; a duplicate `idempotencyKey`/`runId` for an
  active run returns the existing run without re-prompting. SSE
  (`GET /api/event`) is not translated in v1 — successful-run text-part
  events were not probed, so they are not guessed. `chat.abort` sets the
  abort flag before the prompt is posted (an already-aborted run skips
  the prompt and emits `aborted`) and awaits the upstream `interrupt`
  acknowledgement (bounded) before reporting/deleting the run.
- Unknown agents are never silently remapped: a malformed sessionKey or
  an office agent id absent from the agent map yields a `chat` `error`
  event / `resErr` `not_found` (no fallback to the default agent, no
  verbatim passthrough of the office id to OpenCode). Sanitized office
  ids that collide get deterministic `-2`/`-3` suffixes.
- `sessions.patch` model switches apply via
  `POST /api/session/:id/model {model:{providerID,id}}` when a provider
  is resolvable (slash-form ids or `/api/model` lookup); an unresolvable
  model is a `not_found` error response (never a fabricated ok, and
  `resolved` reflects only the model actually applied). In `chat.send`,
  an unresolvable UI-selected model instead proceeds with the OpenCode
  server default and claims no resolved model. `thinkingLevel`
  maps to the model's OpenCode reasoning variant (see Sprint 10 notes
  below; supersedes the earlier office-side-only note).
  `sessions.preview`/`chat.history` propagate upstream errors as
  `resErr` (demo error shape) instead of masking them as empty, and
  `sessions.reset` propagates an upstream DELETE failure as an error
  (the registry entry is retained for retry).
- `config.get` reads the adapter-owned config store (see "Agent files
  and config store" above) with a real SHA-256 hash slice of that file
  (empty hash and `exists:false` before the first `config.set`).
  `sessions.preview` previews additionally carry a `model` field: the
  office settings model for the key when set, otherwise the model derived
  from the latest OpenCode assistant message (`providerID/id`). The demo adapter advertises but never
  emits `heartbeat`, so this adapter does not advertise it either
  (hello events are `chat`, `presence` only).
- Session mapping persists to `~/.hermes/opencode-adapter-sessions.json`
  with **atomic writes** (temp file in the same directory + rename).
  A corrupt registry file is quarantined by rename to
  `<file>.corrupt-<timestamp>` (content preserved) before starting
  empty — the sole copy is never silently overwritten. Loaded entries
  are validated (key `^agent:[A-Za-z0-9-_]+:main$`, session id
  `^ses_[A-Za-z0-9]+$`, non-empty consistent ids); invalid entries are
  dropped with a warning count. Agent map refreshes retain the prior
  maps when a fetch returns empty or errors. Deleting that file forgets
  office→OpenCode sessions; the OpenCode sessions themselves remain on
  the server until deleted/reset.
- Approvals, permissions prompts and questions raised inside OpenCode
  sessions are not surfaced to the office in v1.

## Switching back

Stop the adapter (Ctrl+C; an autostarted OpenCode server child is killed
with it), then start `npm run hermes-adapter` or `npm run demo-gateway` on
the same port and reconnect Studio. No state is shared between adapters
except Studio's own settings.
## OpenCode-only model list (2026-12-12)

`models.list` only ever returns `opencode`-provider models (filtered from the full catalog; falls back to the configured-provider list only if a catalog has no opencode models). The firm model (`gateway.firmModel` / `OPENCODE_FIRM_MODEL`, when configured) is **exclusive** (supersedes pin-first): present in the catalog, it is the only model returned, every `chat.send` uses it, and `sessions.patch` rejects any other model. Live check after Sprint 10.5: exactly 1 model, `opencode/muse-ember-1.1-free`.

## S9 hardening notes (2026-12-12)

- Model ids: `sessions.list` and `sessions.patch` `resolved.model` return the
  bare model id (`modelRef.id`) with `modelProvider` as a separate field, so
  Studio re-joining `provider/model` cannot double-prefix. Stored
  `sessionSettings.model` is normalized to the bare id (with
  `modelProvider` kept alongside). `sessions.preview` has no provider
  sibling field, so it intentionally keeps the composite `provider/model`
  shape (reconstructed from the stored provider + bare id).
- Agent files confinement: `resolveWorkspaceFilePath` realpaths the
  workspace root and the nearest existing parent of the target and rejects
  escapes; a final-component symlink is refused for read/write. Built-in
  agents with an unknown server directory resolve to `not_found` (never
  `process.cwd()`).
- Persistence failures are surfaced, not swallowed: `saveCustomAgentsToDisk`
  returns a boolean and `agents.create`/`agents.update`/`agents.delete`
  (plus the instructed-mark saves in `sessions.reset` and chat) return /
  emit `internal_error` and roll back on failure. Changing an agent's
  instructions clears its `instructedSessionKeys` so the next chat
  re-prepends the new instructions. `agents.create` fetches built-in agents
  before choosing a unique id, and `agents.delete` removes only that
  agent's workspace directory under the agents root.
- The companion Hermes adapter (`server/hermes-gateway-adapter.js`)
  received the parallel S9 hardening: `~/.hermes`-allowlisted workspaces
  with the main workspace reserved, unique `workspace-<newId>` defaults,
  main-only team tools, realpath-confined FS/prompt reads, synchronous
  persistence with signal flush and corrupt-file quarantine, a 256 KiB
  `agents.files.set` cap, a 60k profile-prompt budget, and stat-gated
  `read_file` truncation.

## Sprint 10 notes: reasoning efforts + latency (2026-12-12)

- Per-model efforts: OpenCode models carry `variants` (ids whose
  `settings.reasoningEffort` is set - e.g. muse-ember offers
  minimal/low/medium/high/xhigh/max, hy4-flash offers none/high, and
  big-pickle/flint/iceman/mimo offer none). The adapter extracts those
  ids in `fetchOpenCodeModels` (`variantIdsForModel`) and forwards
  `variants[]` + `reasoning` in `models.list`. The office selector
  offers exactly the selected model's variants (+ Default) via
  `resolveThinkingLevelOptions`, and hides the selector entirely for
  variant-less models; backends without variant reporting keep the
  legacy list.
- Applying an effort: `sessions.patch` and `chat.send` turn a stored
  `thinkingLevel` into the model ref's `variant` only when the target
  model actually lists it (patch rejects unlisted efforts on
  variant-reporting models with `not_found`; variant-less catalogs stay
  lenient and inert). An explicit empty effort clears the variant.
- Persistence: per-session model/thinking settings now persist
  atomically to `~/.hermes/opencode-adapter-session-settings.json`
  (override `OPENCODE_ADAPTER_SESSION_SETTINGS_FILE`, corrupt-file
  quarantine like the other stores) and ride along in `sessions.list` /
  `sessions.preview` as `thinkingLevel`, so selections survive adapter
  restarts. The registry entry also records the last applied
  `modelSignature`, so unchanged model/variant is not re-POSTed per send.
- Latency: the agent directory and model catalog are TTL-cached (60s,
  in-flight deduped) instead of refetched per call - hydration fans out
  to 15 concurrent `sessions.list` calls and the full catalog is
  ~650KB. `chat.send` snapshot/final transcript fetches use
  `?limit=50` (newest messages) instead of the whole history;
  `chat.history`/`sessions.preview` still fetch in full. Replies
  remain sync-then-emit (no SSE streaming translation yet), so text
  still arrives in one delta at generation end.
- Rust Anything (`erkamyaman/rust-anything`) `analyze` was run for the
  delay question: the `server/` unit is readiness 0 / bridgeable 0
  (async I/O), and measured costs are round trips to the local OpenCode
  server plus model generation time - not JS CPU - so no Rust port was
  made; the caching/bounding fixes above address the actual hot spots.
