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
still appear under their OpenCode name with a sanitized id. Each agent's
`workspace` is the OpenCode server's project directory (`location.directory`
from `/api/agent`).

Department leads spawn members **inside OpenCode**: chat a lead (e.g. Theo)
in the office and ask it to delegate — the lead session's subagent tool
spawns the member session server-side. There is no office-side create.

## v1 limitations

- `agents.create`, `agents.update`, `agents.delete`, `agents.get`,
  `agents.files.*`, `config.patch`/`config.set`, `exec.approvals.set`,
  `exec.approval.resolve`, `cron.*`, `wake`, `tasks.list` return
  `unsupported_method` (never fake success). Implemented and advertised in
  hello `features.methods`: `agents.list`, `sessions.list`,
  `sessions.preview`, `sessions.patch`, `sessions.reset`, `chat.send`,
  `chat.abort`, `chat.history`, `agent.wait`, `status`, `config.get`,
  `skills.status`, `models.list`, `exec.approvals.get`.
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
  is stored office-side only (no OpenCode equivalent probed).
  `sessions.preview`/`chat.history` propagate upstream errors as
  `resErr` (demo error shape) instead of masking them as empty, and
  `sessions.reset` propagates an upstream DELETE failure as an error
  (the registry entry is retained for retry).
- `config.get` does a real filesystem check for
  `.opencode/opencode.jsonc` and returns a real SHA-256 hash slice of
  that file (empty when absent). The demo adapter advertises but never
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

`models.list` only ever returns `opencode`-provider models (filtered from the full catalog; falls back to the configured-provider list only if a catalog has no opencode models). The firm model (`gateway.firmModel` / `OPENCODE_FIRM_MODEL`, when configured) is pinned first so the Studio combobox defaults to it. Live check: 11 opencode models, `opencode/big-pickle` first.
