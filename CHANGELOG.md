# Changelog

## Unreleased

### Breaking changes

- Custom-runtime allowlist: bare `host` entries now match the scheme default port only (80 for http, 443 for https); non-default ports must be listed explicitly as `host:port` (`src/app/api/runtime/custom/route.ts`).
- Custom-runtime: an empty allowlist now fails closed with 403 in development unless `CUSTOM_RUNTIME_ALLOW_OPEN=1`; production always requires a configured allowlist.
- Gateway adapters: unknown methods now return an `unsupported_method` error instead of fake success (`server/demo-gateway-adapter.js`, `server/hermes-gateway-adapter.js`).
- None new in this update: the 2D standup board, 2D QA toggle dismiss, hierarchy gate, builder desk-wiring, department offices/seating, department rooms/COO office, uniform east-quarter department rooms, member guidelines, spawn-by-order (including lead-set roleClass/title/characteristics), auto-roles demo-profile seeding, widened builder fallback canvas, pixel COO lead-only parity, demo department leads, corporate firm model entries, and the OpenCode gateway adapter (new `npm run opencode-adapter` runtime on the shared port 18789 — run one adapter at a time) under Added below are non-breaking; no additional breaking changes were added.

### Changed

- Custom-runtime proxy caps/timeout: 1 MiB max request body, 5 MiB max streaming response, 30s upstream timeout (`src/app/api/runtime/custom/route.ts`).
- Gateway-adapter latency: agent directory and model catalog fetches are TTL-cached (60s, in-flight deduped) in the OpenCode adapter instead of refetched per call (hydration starts 15 concurrent `sessions.list` calls; the full catalog is ~650KB), unchanged model/variant is not re-POSTed per send (registry `modelSignature`), and `chat.send` snapshot/final transcript fetches use `?limit=50` instead of the whole history (`chat.history`/`sessions.preview` still fetch in full). Replies remain sync-then-emit (no SSE streaming yet). Rust Anything `analyze` (erkamyaman/rust-anything) flagged the async-I/O `server/` unit as not bridgeable (readiness 0); measured delay was round trips + generation time, not JS CPU, so no Rust port was made.
- Office audio + voice synthesis bypass (non-breaking): chatter murmur removed from `RetroOffice3D` and booth audio short-circuited to null (PR46 equivalent; `getBoothAudioContext` at `src/features/retro-office/RetroOffice3D.tsx:3916` returns null at `:3917`), silencing phone/text key tones, ring, and booth voice. Voice replies are ElevenLabs-only (no MiniMax): with no `ELEVENLABS_API_KEY`, `synthesizeWithElevenLabs` (`src/lib/voiceReply/provider.ts:32`) returns null before any fetch, the route maps null to 204 (`src/app/api/office/voice/reply/route.ts:37`), and the hook silently skips (`src/hooks/useVoiceReplyPlayback.ts:191`) with preview/unlock now respecting `enabled`. The ElevenLabs path is unchanged when a key is present and voice replies are enabled.

### Added

- Hierarchy V1: `OfficeTeam`/`AgentHierarchyProfile` types, normalization, and persistence (`src/lib/office/hierarchy.ts`, `hierarchy` field in `src/lib/studio/settings.ts`), OfficeScreen load/save, RetroOffice3D role/team subtitle, and the AgentEditorModal hierarchy panel. Enforcement partial, since extended (see hierarchy gates under Added below); chat delegation remains not gated.
- 2D pixel office parity: meeting and QA stations plus standup arrival reporting (`src/features/pixel-office/PixelOffice2D.tsx`, `src/features/pixel-office/sim/agentSimulation.ts`, `src/features/pixel-office/PixelSceneBridge.ts`).
- 2D standup board: `OfficeScreen` now renders the same `StandupImmersiveScreen` in 2D mode as the 3D office (`src/features/office/screens/OfficeScreen.tsx:5236`), opened manually via the `PixelOffice2D` Standup button (`src/features/pixel-office/PixelOffice2D.tsx:297`) or by the mirrored auto-open effect (`OfficeScreen.tsx:4063`).
- 2D QA toggle dismiss: clicking the QA lab terminal for an agent that already holds QA clears the hold (`clearOfficeAnimationTriggerHold` plus the synthetic `leave the qa lab` event, `src/features/office/screens/OfficeScreen.tsx:4886`); a first click still sets the hold via `go to the qa lab` (`OfficeScreen.tsx:4923`).
- Hierarchy gates (CR3): exec approvals are gated per approval — each card checks the profile of `approval.agentId ?? panelAgentId` and disables that card's allow actions when `canApprove === false` (`src/features/agents/components/AgentChatPanel.tsx:193`); an explicitly passed `hierarchyLoaded === false` fails closed for allow actions (`AgentChatPanel.tsx:191`), Deny is exempt (`AgentChatPanel.tsx:199`), and the Agents page parent resolve handler re-gates non-deny decisions when loaded (`src/features/agents/screens/AgentsPageScreen.tsx:1147`, block at `AgentsPageScreen.tsx:1159`). The office screen passes `hierarchyState`/`hierarchyLoaded` (`OfficeScreen.tsx:5850`) but wires no `pendingExecApprovals`/`onResolveExecApproval`, so no approval controls render there — office-screen approval gating is not live. Spawn is gated by `canDelegate` on the main-like initiator proxy (first present of `main`/`demo-orchestrator`/`hermes`, fallback focused then selected, `AgentsPageScreen.tsx:296`), rechecked at submit time (`AgentsPageScreen.tsx:936`), with the create modal closing when the gate flips on (`AgentsPageScreen.tsx:314`). Standup calls are gated by `canCallMeetings` on the actual sender: the trigger request carries `agentId` (`src/lib/office/eventTriggers.ts:90`, set at `eventTriggers.ts:821`), threaded through `triggerStandupMeeting` (`OfficeScreen.tsx:3893`, caller at `OfficeScreen.tsx:4126`), with the focused-agent fallback (`resolveStandupInitiatorAgent` via `gateAgentId`, `OfficeScreen.tsx:3916`) only when no sender is present, applied via `canInitiateStandup` (`OfficeScreen.tsx:421`, at `OfficeScreen.tsx:3918`). No explicit profile stays allowed at each loaded gate; chat delegation is not gated (`AgentEditorModal.tsx:318`).
- Builder desk-assignment wiring: `/office` fetches the published builder map (`GET /api/office?workspaceId=default`, `OfficeScreen.tsx:1577`) and merges published desk assignments over settings at consumption time (`src/lib/office/builderDeskMapping.ts:44`, `:93`; `effectiveDeskAssignmentByDeskUid` at `OfficeScreen.tsx:1591`, passed to `RetroOffice3D` at `OfficeScreen.tsx:4978`) — builder wins for mapped agents, settings stand otherwise. Full builder layout (objects/zones/geometry) remains deferred per `docs/adr-builder-wiring.md`.
- Department offices + seating: five department desk clusters (4 `desk_cubicle` desks per department, stable `dept-<dept>-desk-<n>` ids) in fresh default layouts (`src/features/retro-office/core/furnitureDefaults.ts:480`, appended last at `:648`, stable `_uid` preserved by `materializeDefaults` at `:651`), named `zone_dept_<dept>` `desk_zone` entries (capacity 4) in the starter schema (`src/lib/office/schema.ts:440`), and seating fill in `OfficeScreen`: agents with a department but no desk fill free cluster desks after the builder merge, so precedence is builder > department-fill (`OfficeScreen.tsx:1674`, fill at `:1687`; passed to `RetroOffice3D` at `:5132`). A read-only Departments panel sits in the chat roster sidebar (`OfficeScreen.tsx:5903`). Notes: seating fill is 3D-only today (`department` appears only in map comments in `src/features/pixel-office/` at `hermesHqMap.ts:163`, `:375`; `PixelOffice2D` gets no `deskAssignmentByDeskUid`); `ensureOfficeDepartmentAreas` (`furnitureDefaults.ts:907`) is exported for persisted pre-department layouts but not yet chained in `RetroOffice3D` (`RetroOffice3D.tsx:2528`).
- Member guidelines/rules system: `src/lib/office/departments.ts` defines the five departments (charter/color/placeId at `:27`), `departmentForAgent` (explicit `departmentId`, else valid `teamId`, `:85`), and `resolveMemberGuidelines` (`:252`) returning charter-prefixed numbered `1.1..` rules by role class (lead/member/contractor/intern, `guidelinesForRole` at `:139`); agents without a hierarchy profile default to the member class with all authority flags false.
- Spawn-by-order: `canLeadSpawn`/`buildSpawnOrder` in `src/lib/office/departmentSpawn.ts:70` and `:90` (owner/executive any department, else resolved department lead + `canDelegate`; lead-class `roleClass` spawns owner/executive-only at `:81`-`:84`; null on unauthorized/empty task; packet fields `roleClass`/`title`/`characteristics` at `:22`-`:28`; draft `teamId = departmentId`, `reportsTo` = lead), wired into the Agents page Departments section (`AgentsPageScreen.tsx:2029`, gated button at `:371`). Firm dev-team files under `.opencode/agents/` mirror this: the 5 department leads are `mode: all` and may spawn only their own department's members (subagent deny-`*` before the own-department allow, e.g. `.opencode/agents/strategy/product-manager.md:3` and `:6`); the 7 members are `mode: subagent` and never spawn.
- Demo department leads: the demo gateway roster adds `demo-lead-strategy`, `demo-lead-architecture`, `demo-lead-agents`, `demo-lead-experience`, and `demo-lead-verification` (`server/demo-gateway-adapter.js:42`, `:53`, `:64`, `:75`, `:86`).
- Corporate firm model doc: `docs/corporate-firm-model.md` documents the firm structure mirrored in the office (COO (Orchestrator) + five departments, department leads issuing spawn orders to their own members, verification as the QA/compliance gate).
- Department rooms + COO office (Sprint 6): walled 3D department rooms (`room-strategy`, `room-architecture`, `room-agents`, `room-experience`) around the existing desk clusters, each with a `dept-<dept>-lead-desk`, plus a `coo-office` room with a capacity-1 `coo-office-desk` executive desk (`DEPARTMENT_ROOM_RECTS`/`COO_OFFICE_ROOM_RECT` in `src/features/retro-office/core/furnitureDefaults.ts:1068`/`:1082`; `ensureOfficeDepartmentRooms`/`ensureOfficeVerificationLeadDesk`/`ensureOfficeCooOffice` at `:1291`/`:1353`/`:1380`, flag-gated by `hermes-office-department-rooms-migration-v1`, chained in `RetroOffice3D.tsx:2538`). Contract in `src/lib/office/departments.ts` (`roomId`/`leadDeskId` per department at `:42`–`:79`, `COO_OFFICE` at `:85`); starter-schema `zone_coo_office` (capacity 1) at `src/lib/office/schema.ts:482`. Verification's room is the existing QA lab (`qa-lab`): the `dept-verification-lead-desk` sits inside it with no new outer walls. Seating fill now prefers the resolved lead's lead desk and the COO candidate's (executive/owner, else `demo-orchestrator`, else `main`) `coo-office-desk` (`OfficeScreen.tsx:1700`, `:1714`, `:1725`), still after settings+builder. Pixel: fully perimeter-enclosed room zones and desks are present in the pixel map (`room-strategy`/`room-experience`/`qa-lab`/`room-agents`/`coo-office`/`room-architecture` zones and `desk-coo-lead`/`desk-verification-lead`/`desk-east-*` desks in `src/features/pixel-office/map/hermesHqMap.ts:366`–`:378`, `:447`–`:457`), with exactly the intended door tiles per room and floored x56 door tiles (`tests/unit/pixelOfficeMap.test.ts:173`, `:208`); pixel lead slots remain map-level only (`hermesHqMap.ts:374`) and pixel department seating fill is not landed (3D-only). Verification QA corridor: the lead seat is ROAM-reached via the QA east-wall gap, while desk-1..4 stay in sealed interior pockets (`tests/unit/departmentRoomsReachability.test.ts:279`). Layout table in `docs/corporate-firm-model.md` section 7. Non-breaking.
- Uniform equal department rooms + COO office in east quarter (Sprint 7): every department and the COO office share one 360x280 3D template (origins north y40 strategy1820/experience2240/agents2660, south y400 architecture1820/COO2240/verification2660; `src/features/retro-office/core/furnitureDefaults.ts:576`-`:590`, template at `:1507`, migration `hermes-office-uniform-rooms-migration-v1` at `src/features/retro-office/core/constants.ts:15`, `ensureOfficeUniformRooms` at `furnitureDefaults.ts:1737`; `CANVAS_W` 3600 at `constants.ts:31`). Verification department room is now east `room-verification` (`src/lib/office/departments.ts:78`); the west QA lab remains a lab facility. Pixel: six uniform 12x11 east blocks incl. walls (`src/features/pixel-office/map/hermesHqMap.ts:117`-`:118`, `:202`-`:209`, zones `:500`-`:505`), with legacy west strategy/experience pods retained as the 10x9 west exception (`hermesHqMap.ts:492`-`:493`; `tests/unit/pixelOfficeMap.test.ts:122`-`:126`). Demo roster names (8, `FirstName (Title)`): Avery (COO), Ivy (Researcher), Rune (Builder), Sana (Strategy Lead), Mika (Lead Architect), Theo (Agents Lead), Lena (Experience Lead), Omar (Verification Lead) (`server/demo-gateway-adapter.js:13`-`:91`; builder seed title `Builder` at `server/demo-gateway-adapter.js:37`). Layout table updated in `docs/corporate-firm-model.md` section 7. Non-breaking.
- Auto-roles seeding + lead-set spawn + builder canvas + pixel COO parity (Sprint 7): `suggestedDemoProfile` / `withDemoAgentProfiles` in `src/lib/office/departments.ts:191` / `:239` synthesize profiles for all 8 demo ids lacking explicit profiles (explicit profiles unchanged; `withDemoDepartmentLeadProfiles` is now a deprecated alias at `:295`), and `AgentEditorModal` seeds hierarchy defaults from `suggestedDemoProfile` only when no explicit profile exists (`src/features/agents/components/AgentEditorModal.tsx:146`-`:158`). Spawn packets carry `roleClass`/`title`/`characteristics` (`src/lib/office/departmentSpawn.ts:22`-`:28`, options at `:35`-`:38`, defaults at `:100`-`:112`); lead-class spawns are owner/executive-only (`canLeadSpawn` at `:70`, restriction at `:81`-`:84`; form lead option gated at `AgentsPageScreen.tsx:2115`), the title is applied best-effort via `agents.update` role (`AgentsPageScreen.tsx:1193`), the banner shows the fields (`AgentsPageScreen.tsx:2268`-`:2270`), and they are delivered to the created agent by chat (`AgentsPageScreen.tsx:1276`-`:1278`). Builder fallback canvas widened to 3600x720 (`src/app/office/builder/page.tsx:9`-`:13`). Pixel COO office is lead-only capacity-1 parity: only `desk-east-coo-lead` plus 2 visitor chairs, no `desk-east-coo1`..`4` (`src/features/pixel-office/map/hermesHqMap.ts:365`-`:409`; `tests/unit/pixelOfficeMap.test.ts:173`-`:183`). Non-breaking.
- OpenCode runtime mode (v1): new `server/opencode-adapter.js` (`npm run opencode-adapter` in `package.json`) bridges the Hermes3D WS gateway protocol (hello-ok protocol 3, `adapterType: "custom"` + `adapterName: "opencode"` at `server/opencode-adapter.js:1001`-`:1002`) to the OpenCode v2 HTTP API (probed routes in the file header at `:9`-`:33`; health is `GET /api/info`, `/api/health` is 404). All three bundled adapters default to `ws://localhost:18789` (demo `server/demo-gateway-adapter.js:7`/`:545`, hermes `server/hermes-gateway-adapter.js:61`/`:1256`, opencode header `:42`) — run one adapter at a time. 13 methods are implemented and advertised (`IMPLEMENTED_METHODS` at `:136`-`:150`: agents.list, sessions.list/preview/patch/reset, chat.send/abort/history, agent.wait, status, config.get, skills.status, models.list); everything else (agents.create/update/delete/get, files.*, config.set/patch, exec.*, cron.*, wake) returns `unsupported_method` (`:986`) — no fake success. Office ids sanitize `/` to `-` with registry maps (`:221`, `:464`-`:466`); `plan` and hidden compaction/title/summary are skipped (`:173`, filter `:463`). Display mapping (`DISPLAY_MAP` at `:155`-`:171`): build -> Avery (COO) (default, `:997`), 5 leads, 7 members, general, explore. v1 limits: chat is sync-then-emit (prompt -> experimental wait at `:812` -> messages -> one full-text delta at `:855` + final/presence; SSE `/api/event` not translated; failed runs emit a chat error, never a fake reply); the session registry persists to `~/.hermes/opencode-adapter-sessions.json` (override `OPENCODE_ADAPTER_SESSIONS_FILE`, load at `:245`); autostart probes `/api/info` and spawns `opencode serve` when unreachable (`:384`, `:436`, deadline `:413`); `models.list` never forwards model `settings` (header `:28`-`:29`, handler `:957`). Config env names only (header `:42`-`:48`): `OPENCODE_ADAPTER_PORT`, `OPENCODE_SERVER_URL`, `OPENCODE_SERVER_AUTOSTART`, `OPENCODE_BIN`, `OPENCODE_SERVER_PASSWORD`/`OPENCODE_PASSWORD` (Basic user `opencode`, sent only when set, never logged), `OPENCODE_ADAPTER_SESSIONS_FILE`. Spec-status row and runtime-modes note in `docs/corporate-firm-model.md` section 8. CR fix pass (2026-12-12, supersedes the v1 autostart/registry/chat/hello claims above where they conflict; historical line cites above retained, superseded where moved, fresh cites for touched claims only): WS `verifyClient` allows absent Origin or `http://localhost:*`/`http://127.0.0.1:*` only (`isAllowedWsOrigin` at `server/opencode-adapter.js:281`, `verifyClient` at `:1470`; hello-ok retains `operator.admin` at `:1434` on localhost trust); autostart is loopback-only (`isLoopbackHostname` at `:276`, refusal at `:610`-`:613`, 45000 ms deadline now at `:664`) and Windows `.ps1` shims spawn via `powershell -NoProfile -ExecutionPolicy Bypass -File` with `shell:false` (`:545`-`:549`; `.cmd`/`.bat` via ComSpec at `:538`-`:543`); the session registry writes atomically (temp file in same dir + `renameSync`, `saveRegistryToDisk` at `:395`, rename at `:404`) and quarantines corrupt files to `<file>.corrupt-<timestamp>` (`:382`-`:383`); `ocFetch` has a bounded 30000 ms default timeout (`:472`; `/wait` 180000 at `:1202`) and a 5 MiB capped body read (`MAX_RESPONSE_BYTES` at `:259`, `readResponseBodyCapped` at `:420`); `chat.send` errors on a stale/no-new-assistant reply instead of replaying the prior reply (pre-prompt snapshot at `:1155`/`:1158`, guard at `:1222`-`:1223`); `sessions.patch` returns `resErr` `not_found` on an unresolvable model (`:986`/`:990`). Hello events are now `chat`/`presence` only (`:1421`). Non-breaking.

- OpenCode backend mode: first-class `opencode` Studio backend (adapterType + WS chat) via `npm run opencode-adapter`, with auto-seeded hierarchy profiles for firm agents in the editor and department seating.
- Firm model policy: one Studio setting (`gateway.firmModel`) defaults every OpenCode-mode agent session to the same model (explicit configured per-session choice still wins); spawn packets carry lead-chosen model overrides applied to spawned agents.
- OpenCode adapter persistence suite (PR45 equivalents, supersedes the v1 OpenCode limitations above where they conflict): `IMPLEMENTED_METHODS` now lists 21 methods (`server/opencode-adapter.js:258`) — custom agents persist via `agents.create`/`update`/`delete` (registry file, env `OPENCODE_ADAPTER_AGENTS_FILE`; built-in update/delete `unsupported_method`, unknown `not_found`), `agents.files.get`/`set` read/write real workspace-sandboxed files under a 256 KiB cap (`MAX_AGENT_FILE_BYTES` at `:252`), and `config.get`/`set`/`patch` use an adapter-owned store (never the real OpenCode config). Deviations: no FS tool-loop tools or profile/`COMPANY.md`/skill prompt assembly (OpenCode agents carry their own prompts and native file tools); custom agents chat via `build` with instructions prepended to the first message only. Atomic writes + corrupt-file quarantine (`writeJsonAtomic` at `:528`, `quarantineCorruptFile` at `:542`). Non-breaking.
- Hermes adapter persistence + prompt assembly (PR45 equivalents, adapted): workspace-sandboxed `FS_TOOLS` (`server/hermes-gateway-adapter.js:215`) and `buildAgentSystemPrompt` (`:339`) assembling profile files + `COMPANY.md` + workspace skills within a 60000-char budget (`:305`), with agents/agent-files/gateway-config persisted atomically to `~/.hermes/hermes3d-*.json` (`:496`-`:498`; config deliberately not the real `~/.hermes/config.json`). Deviation: no chat-language rule is appended (`:300`-`:302`). Non-breaking.

### Fixed

- Studio settings writes are atomic (temp file + rename) and corrupt settings files are quarantined with defaults returned (`src/lib/studio/settings-store.ts`).
- `hermes-agent` profile now round-trips through settings normalization/merge instead of being dropped (`src/lib/studio/settings.ts`).
- Color semantics guard: raw amber hue utilities removed from `GatewayConnectScreen.tsx` (`src/features/agents/components/GatewayConnectScreen.tsx`).
- Firm model is now exclusive and set to Muse Ember 1.1: with `gateway.firmModel` configured (`opencode/muse-ember-1.1-free` on this instance), the OpenCode adapter's `models.list` returns only that model (superseding pin-first), `chat.send` always uses it even over a different stored per-session model, and `sessions.patch` rejects any other model with `not_found` ("Firm model policy") — every agent runs the one firm model; per-agent reasoning effort (a variant of that model) still applies. This supersedes the Sprint 8.5 explicit-model-wins precedence.
- Reasoning efforts now match the selected model: the OpenCode adapter extracts per-model `variants` (ids with a `reasoningEffort` setting) in `fetchOpenCodeModels` (`variantIdsForModel` at `server/opencode-adapter.js:1445`) and forwards `variants[]`/`reasoning` in `models.list`; the office selector (`resolveThinkingLevelOptions` at `src/features/agents/components/AgentChatPanel.tsx:969`) offers exactly the selected model's efforts — now including `max` (muse-ember/subq/deepseek/tidepool) and `none` (hy4-flash/nemotron) — and hides entirely for variant-less models (big-pickle, flint, iceman, mimo), instead of one hardcoded list (`max` was missing, phantom efforts showed for models with none). A selected effort is applied as the OpenCode model `variant` by `sessions.patch`/`chat.send` (only when the model lists it; patch rejects unlisted efforts on variant-reporting models), and per-session model/thinking settings persist atomically to `~/.hermes/opencode-adapter-session-settings.json` (`loadSessionSettingsFromDisk` at `server/opencode-adapter.js:668`) and ride along in `sessions.list`/`sessions.preview`, so model+effort survive reloads and adapter restarts. Verified live: Muse Ember offers Max, selecting it sets `variant: max` on the OpenCode session, and both survive an adapter restart.
- Office chat no longer looks like a new session on every reload: opening an agent chat in `/office` now runs the full history sync for the focused agent (`attemptFocusedHistoryLoad` at `src/features/office/screens/OfficeScreen.tsx:3219`, intent planned by `resolveRuntimeSyncFocusedHistoryLoadIntent` at `src/features/agents/operations/runtimeSyncControlWorkflow.ts:142`, bounded at 3 attempts per session/epoch with one 2.5s retry), restoring the persisted adapter transcript into the panel, and `onLoadMoreHistory` refetches with a doubled limit instead of a no-op. Backend sessions were already single and persistent (one `agent:<id>:main` registry entry per agent in the OpenCode adapter); only sessions reset via the explicit New-session button (or `/new`//`/reset`) start fresh. Verified live: reload and adapter-restart both restore Theo's history with the same OpenCode session id.
- Model/thinking selector in the office chat no longer resets on re-hydration: `OfficeScreen` `onModelChange`/`onThinkingChange` (`src/features/office/screens/OfficeScreen.tsx:6045` / `:6056`) now call `applySessionSettingMutation` (`:6046` / `:6057`) — optimistic update + `sessions.patch` + rollback — instead of local dispatch only, which the adapter's fallback-model hydration overwrote. `AgentChatPanel` also strips a double-prefixed `provider/provider/id` value to the canonical composite when the stripped value matches a known option (`src/features/agents/components/AgentChatPanel.tsx:1498`-`:1509`).

## [0.1.4] - 2026-04-23

Runtime Profiles, Multi-Floor Offices, Remote Collaboration, and Diagnostics.

This release converges the runtime-profiles, office-systems, hermes3doctor, and selective `vera_lane` work into one branch. Backends become named profiles, the office becomes a multi-floor building, remote offices gain server-backed messaging and handoffs, and a new diagnostics CLI makes setup and troubleshooting first-class.

### Added

- Named runtime profiles for `hermes`, `demo`, `local`, `hermes3d`, and `custom` backends, each storing its own URL and token in Studio settings instead of a single global pair (`docs/runtime-profiles.md`, `src/lib/runtime/*`).
- Multi-floor office runtime model with one runtime binding per floor and persistent per-floor state, including `lobby`, `hermes-ground`, `hermes-first`, `local-runtime`, `hermes3d-runtime`, `custom-second`, `training`, `traders-floor`, and `campus` (`src/lib/office/floors.ts`, `docs/integrations/runtime-profile-architecture.md`).
- Floor roster persistence and a floor navigation HUD for moving between runtime-backed floors in a single session (`src/lib/office/floorRoster.ts`, `src/features/office/components/OfficeFloorNav.tsx`, `src/features/office/hooks/useOfficeFloorRuntimePersistence.ts`).
- Remote office messaging API for cross-office direct messages with structured assistant-history reply resolution (`src/app/api/office/remote-message/route.ts`).
- Remote office handoff API for sending task / context / deliverables / acceptance criteria to a remote agent through the runtime layer (`src/app/api/office/remote-handoff/route.ts`, `src/lib/runtime/agentMessaging.ts`).
- Local file upload route for chat attachments with allowlisted MIME types and a 10 MB upload cap (`src/app/api/files/upload/route.ts`).
- `hermes3doctor` diagnostics CLI with profile-scoped and `--all-profiles` runs, Hermes / demo / custom-runtime probes, gateway failure classification, JSON output, and a `npm run doctor` script (`scripts/hermes3doctor.mjs`, `scripts/lib/hermes3doctor-core.mjs`, `package.json`).
- New product and architecture docs covering runtime profiles, multi-floor architecture, the hermes3doctor spec, runtime profile architecture, the refreshed roadmap, multi-agent beta, and the bulletin-board, desk-progression, hierarchy-and-teams, meeting-room-workflow, QA-department, and whiteboard specs (`docs/`).

### Changed

- Runtime provider selection is now profile-aware across `hermes`, `demo`, `local`, `hermes3d`, and `custom` instead of collapsing into one generic path (`src/lib/runtime/createRuntimeProvider.ts`, `src/lib/runtime/{hermes,demo,custom}/provider.ts`).
- Studio settings now persist per-profile URL/token entries and an active profile selection, with coordinated bootstrap and hydration paths (`src/lib/studio/settings.ts`, `src/lib/studio/settings-store.ts`, `src/lib/studio/coordinator.ts`).
- Remote agent chat panel and remote office presence flows updated for the new server-backed delivery and reply behavior (`src/features/office/components/RemoteAgentChatPanel.tsx`, `src/features/office/hooks/useRemoteOfficePresence.ts`).
- Hardened production security headers: strict CSP with `'unsafe-eval'` only in dev, `Referrer-Policy`, `X-Content-Type-Options`, `X-Frame-Options: SAMEORIGIN`, restrictive `Permissions-Policy`, `Cross-Origin-Resource-Policy: same-origin`, and HSTS in production (`next.config.ts`).
- Access gate rewritten with constant-time token comparison, a per-IP rate limiter (10 attempts / 60s), and `TRUSTED_PROXY=1`-gated `X-Forwarded-For` handling to prevent IP spoofing (`server/access-gate.js`).
- Custom runtime provider and proxy URL handling tightened around runtime boundaries and allowlists (`src/lib/runtime/custom/provider.ts`, `src/lib/gateway/proxy-url.ts`).

### Fixed

- Repaired merge-corrupted files and removed tracked merge artifacts left over from the earlier overlapping branch stack.
- Resolved a UTF-8 / Turbopack parsing issue and cleaned up Turbopack root and optional-dependency resolution warnings (`next.config.ts`).
- Office navigation and pathfinding behavior tightened around floor-aware routing and runtime persistence (`src/features/office/screens/OfficeScreen.tsx`, `src/features/retro-office/RetroOffice3D.tsx`).

### Tests

- Added unit coverage for `hermes3doctor`, office floors, floor roster, runtime connection, gateway connection, office floor runtime persistence, agent fleet hydration derivation, and studio settings coordinator behavior (`tests/unit/`).

### Docs

- Replaced top-level `MULTI_AGENT_BETA.md` and `ROADMAP.md` with stubs that point to canonical docs under `docs/`, and added a runtime profiles reference from `README.md`.
- Expanded `README.md` to describe `Local` and `Hermes3D` runtime modes and persistent backend profile configuration, including the additional `local` and `hermes3d` values for `HERMES3D_GATEWAY_ADAPTER_TYPE`.

### Notes

- This release bumps the in-repo app version to `0.1.4`. After merging, cut the GitHub release/tag as `v0.1.4`.
- This is still an early-stage release. Remote office workflows, runtime profiles, multi-floor offices, and the diagnostics CLI will continue to iterate quickly in upcoming versions.

## [0.1.3] - 2026-03-28

Remote Offices, Skills Marketplace, and Company Builder.

This release expands Hermes3D from a single-office viewer into a more complete AI workplace, with guided setup, richer agent operations, remote office support, and stronger security hardening.

### Added

- New onboarding wizard for first-time setup, including gateway connection, prerequisites, company details, and initial agent configuration.
- New packaged skills marketplace with trigger-driven office routing, including starter skills like Todo Board and SOUNDHERMES.
- New office agent management wizard for creating and managing agents directly from the office experience.
- New multi-agent beta support for remote office layouts, presence sync, and remote messaging.
- New company builder wizard with AI-assisted organization generation and bootstrap planning.
- Runtime gateway URL fallback through `/api/studio` for more reliable environment-specific setup.

### Changed

- Improved UI polish, responsiveness, and accessibility across the main app and office surfaces.
- Hardened access control so gating applies across all routes, not only `/api`.
- Enforced voice upload size limits before buffering.

### Fixed

- Closed multiple path traversal and file-path validation gaps in local file operations.
- Resolved symlink handling issues in path suggestions.
- Improved office navigation and pathfinding by fixing diagonal corner-cutting, metadata-driven blockers, collision-aware routing, and A* failure behavior.
- Removed a TypeScript TS2367 build blocker in `skillGymDirective`.

### Docs

- Added an Agent Bus integration guide for visualizing AI sessions in Hermes3D.
- Refreshed the public roadmap.

### Notes

- This is still an early-stage release. The platform is moving quickly, especially around remote office workflows, skills, and guided setup, so expect rapid iteration in upcoming versions.

## [0.1.2] - 2026-03-20

### Added

- An in-app avatar creator for agents with live 3D preview, appearance presets, and accessory controls for customizing office avatars.
- A unified agent editor modal in the office that lets you edit avatars alongside agent brain files such as `IDENTITY.md`, `SOUL.md`, `AGENTS.md`, `USER.md`, `TOOLS.md`, `MEMORY.md`, and `HEARTBEAT.md`.
- Structured avatar profile persistence and normalization so studio settings can store full avatar appearance data per gateway and agent instead of only avatar seeds.
- A `DEBUG` environment toggle for controlling the gateway event console in the office UI.

### Changed

- Reworked office avatar rendering so 3D agents reflect saved appearance profiles, including hair, clothing, hats, glasses, headsets, backpacks, and other visual variations.
- Replaced avatar shuffle entry points in the chat and office surfaces with avatar customization flows that open the editor directly.
- Updated the office HUD with a compact agent roster, overflow handling, and direct shortcuts into per-agent editing from the 3D office view.
- Expanded the brain editor so `IDENTITY.md` fields are edited in structured form and agent renames can be applied to the live gateway agent after saving.
- Defaulted the gateway event console to a collapsed state and made it optional from environment configuration.
- Updated hydration and store state to carry full avatar profiles through agent loading, persistence, and rendering.

### Fixed

- Fixed WebSocket gateway authentication during the upgrade handshake by wiring access control through the `ws` `verifyClient` flow.
- Fixed the gym release directive TypeScript error by adding explicit `"release"` support to office gym directives and aligning release-hold logic.
- Corrected studio settings merging and normalization for avatar data so saved office appearances survive reloads and patch updates.
- Kept skill gym hold state active for release directives during office animation trigger reconciliation.

### Tests

- Added unit coverage for avatar profile persistence, studio settings normalization, and fleet hydration with structured avatar data.
- Expanded end-to-end coverage for avatar settings fixtures, office header and sidebar flows, voice reply settings persistence, disconnected office settings surfaces, and office route expectations.

## [0.1.1] - 2026-03-19

### Added

- Uploaded entire repo

## [0.1.0] - 2026-03-16

### Added

- Initial public Hermes3D project documentation, including `README.md`, `VISION.md`, and `ARCHITECTURE.md`.
- A gateway-first web UI for connecting to backend agents, monitoring runtime activity, and managing agent workflows.
- A retro-office 3D environment for visualizing agent activity, spatial interactions, and immersive operational surfaces.
- An office builder flow for editing and publishing office layouts.
