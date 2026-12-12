# Office Builder Decision

Status: decision-ready note for COO (Orchestrator). Scope: why the published office-builder map is not rendered at `/office` today, and what wiring it would take. Verification: `tests/unit/officeBuilderDisconnect.test.ts` (tripwire — passes today; must be rewritten to assert consumption when wiring lands).

## Evidence

### The published-map API exists, and only the builder side consumes it

- `src/lib/office/store.ts` exports `getPublishedOfficeMap(workspaceId): OfficeMap | null` — reads the server-side office store, finds the published record for the workspace, normalizes that version's `mapJson` against an empty-map fallback.
- Consumers today (repo-wide search):
  - `src/app/office/builder/page.tsx` — server component; `normalizeOfficeMap(getPublishedOfficeMap(WORKSPACE_ID), starterFallback)` feeds `OfficeBuilderPanel initialMap`.
  - `src/app/api/office/route.ts` — `GET` returns it as the `publishedMap` JSON field. No client code reads `publishedMap` (search finds no other reference).
- `src/features/office/screens/OfficeScreen.tsx` (the `/office` screen) imports neither `getPublishedOfficeMap` nor `@/lib/office/store` — asserted by the tripwire test. It renders `RetroOffice3D` / `PixelOffice2D` from the live agent/settings state instead.

### Two incompatible desk-assignment representations

| | Builder map | Live settings |
|---|---|---|
| Owner | `src/lib/office/schema.ts` `OfficeMap.deskAssignments` | `src/lib/studio/settings.ts` studio desk assignments |
| Key | **agentId** — `normalizeDeskAssignments` iterates `[agentId, raw]`, value `{ deskObjectId, seatAnchor, facingDegrees }` (seed: `main -> desk_a`) | **deskUid** — per gateway key, `Record<deskUid, agentId>` (normalize + patch paths) |
| Direction | agent -> desk geometry | desk -> agent (inverted index) |
| Live surface | none at `/office` | `RetroOffice3D` `onDeskAssignmentChange(deskUid, agentId | null)`; `OfficeScreen` handler writes it back through settings |

Wiring therefore needs a desk-id mapping (`deskObjectId` <-> live `deskUid`) and an index inversion, plus a policy for agents/desks present on only one side. It is not a fetch-and-render change.

### Both renderers hardcode layout today

- 3D: layout comes from the live places/desk config in the retro-office renderer; nothing accepts an `OfficeMap`.
- 2D: layout comes from `buildHermesHqMap()` (fixed tile map in `src/features/pixel-office/map/hermesHqMap.ts`).
- Builder `OfficeMap` is a 1600x900-style pixel canvas (objects, zones, collisions, spawn points, lights). No adapter exists from that canvas to 3D world units or 2D tiles, and no `assetId -> renderer object` mapping exists.

## Options

### A. Wire the builder map into /office (full)

Fetch/props the published map into `OfficeScreen`, adapt it into both renderers (objects, zones, desks, spawns), invert desk assignments into settings form.

- Cost: high — a new adapter layer per renderer, coordinate transforms (builder px -> 3D world, builder px -> pixel tiles), asset mapping, unpublished/empty-map fallback (builder page falls back to a starter map; `/office` must fall back to today's hardcoded layout, never to empty), and parity tests for both renderers.
- Risk: silent layout regressions in the live office; desk-assignment inversion bugs evicting agents from desks; builder maps authored against assets the renderers cannot draw.

### B. Keep the builder standalone (explicit, documented)

Builder remains an authoring/publishing sandbox; `/office` stays canonical from settings + hardcoded renderer layouts. The `publishedMap` API field stays builder-facing only.

- Cost: near zero now; the tripwire test prevents accidental silent drift.
- Risk: user-expectation gap — publishing in the builder appears to do nothing at `/office`. Mitigated only by documenting it (this note) until A/C is scheduled.

### C. Hybrid: wire desk assignments only

Consume only `deskAssignments` from the published map (inverted into settings `deskUid -> agentId`), keep renderer layouts hardcoded.

- Cost: medium — still needs the `deskObjectId <-> deskUid` mapping and a seat/facing policy, but no canvas/asset adapter.
- Risk: desks in the builder map may not correspond to live desk objects; geometry (seatAnchor/facingDegrees) has no live consumer today, so most of the value would be dropped.

## Recommendation

**B now, A as a staged Sprint-2 increment behind an ADR.** Foundations-first (TEAM_PLAN Sprint 1) applies: wiring is renderer-adapter work, not a data fetch, and the desk-index inversion touches the live assignment path. Before any wiring code, an ADR must fix: (1) coordinate transforms per renderer, (2) `assetId` and `deskObjectId` mappings, (3) inverted-index merge policy, (4) unpublished-map fallback to current layouts. Option C is not recommended standalone — it pays the inversion cost without the visible payoff.

## 2D parity (meeting / QA stations)

### Already present in 2D (simulation level)

- `PixelStationKind` includes `qa_lab` and `meeting_seat`; `buildHermesHqMap` places a `qa_lab` station and ten `meeting_seat` stations around the meeting table.
- `buildPixelInputs` routes QA holds (`qa_lab`) and standup (`pendingStandupRequest -> standup`); the sim gathers agents at meeting seats for standup and sends QA-held agents to the QA lab. So 2D agents already *visit* meeting/QA stations.

### Gap: no user interaction surface (resolved below)

- `PixelOfficeScene.renderFurniture` originally made only `jukebox` and `kanban_board` objects interactive (pointer over/out/up -> `bridge.callbacks.onStationInteract`).
- `PixelInteractiveStationKind` was `"jukebox" | "kanban"` only, and `PixelOffice2DProps` had only `onJukeboxInteract` / `onKanbanInteract`.
- The follow-up below wires meeting + QA click targets and 2D standup-arrival reporting through that same `onStationInteract` path; a dedicated `qa_terminal` object kind was added at the QA station so QA emission stays object-driven like the other stations.

### Meeting, QA, and standup arrivals wired (CR-12 + Sprint-1 follow-up)

- Meeting click: `PixelOfficeScene.renderFurniture` makes the `meeting_table` object interactive via `pixelInteractiveStationKindForObjectKind` (`PixelSceneBridge.ts`), emitting `"meeting"` through the existing `onStationInteract` path. `PixelOffice2D` dispatches it to `onMeetingInteract`, and `OfficeScreen` handles it by dispatching the same local synthetic chat event the office already uses for immediate office triggers (main-agent session, `"standup meeting"`), which sets `pendingStandupRequest` (2D agents gather at meeting seats) and flows through the existing standup effect into `standupController.startMeeting("manual")` — the same handler the 3D round-table click uses. CR2-09: the 2D handler now ALWAYS sets `pendingStandupRequest` directly (initiator = focused/main/first agent, whose sessionKey keeps chat correlation), so non-`main` gateways gather too; there is no direct `startMeeting` fallback. CR2-08: both the 2D click, the pending-effect funnel, and the 3D round-table handler gate on the initiator's explicit hierarchy profile — `canCallMeetings=false` blocks the start (existing `setError` message); agents without a profile are allowed (backward compat).
- Standup arrivals (2D): `PixelOfficeScene` now computes arrived participants on each sim tick with the pure `resolvePixelStandupArrivedAgentIds` helper in `PixelSceneBridge.ts` — sim poses within half a tile of their assigned `meeting_seat` center, restricted to the meeting's `participantOrder`, only while the meeting phase is `gathering`/`in_progress` (the same gating as 3D). The scene calls `bridge.callbacks.onStandupArrivalsChange` only when the arrived set changes; `PixelOffice2D` forwards that to its `onStandupArrivalsChange` prop, which `OfficeScreen` wires to `standupController.reportArrivals` — the identical handler the 3D office uses — so a 2D-gathered meeting now advances from `gathering` to `in_progress` server-side. Covered by `tests/unit/pixelOfficeStandupArrivals.test.ts` (all/some/none arrived, no standup, non-participant exclusion).
- Standup board (2D, Sprint-2 follow-up): `OfficeScreen` now renders the same `StandupImmersiveScreen` (same `meeting`/`onClose` props) the 3D office renders inside `RetroOffice3D`, as a React overlay sibling after the canvas `</section>` when `officeRenderMode === "2d"` and the board is open. The component root is `fixed inset-0 z-50`, so it stacks over the Phaser canvas and receives pointer events itself (close button included), exactly as in 3D. Open state mirrors 3D: auto-open once per meeting at `in_progress` when everyone has arrived and `openBoardByDefault` is set, plus a manual `Standup` button in `PixelOffice2D` shown whenever a meeting exists, so the board is reachable during `gathering` too. 3D rendering is unchanged (its own instance). Covered by `tests/unit/officeStandupBoard2d.test.ts`.
- QA click: the QA station (47,32) in the server room now has a dedicated `qa_terminal` object at (47,31) (replacing the generic `desk_monitor` there; desk-monitor art under its own kind, blocking/footprint unchanged). The bridge maps `qa_terminal -> "qa_lab"`, so the same `renderFurniture` emission path makes only that object emit `qa_lab`. `PixelOffice2D` dispatches it to `onQaLabInteract`; `OfficeScreen` handles it with the same synthetic chat-event pattern as the meeting handler, using the proven QA phrase `"go to the qa lab"` (matches the `qaIntentPatterns` in `deskDirectives.ts`, which sets `qaHoldByAgentId` in `eventTriggers.ts`) for the focused agent (selected chat agent, else selected agent, else `main`, else first agent; no-op if there is no agent). The existing effects then set `qaTestingAgentId`/focus for that agent, and the 2D sim walks them to the `qa_lab` station. No new screen and no new immersive flow: the QA immersive view remains 3D-only, so in 2D the click effect is the QA hold + focus/chat for the routed agent — the same surface chat-intent QA already had in 2D.
- QA toggle dismiss (2D, Sprint-2 follow-up): clicking `qa_terminal` again for the same agent clears that agent's QA hold instead of re-setting it. The `OfficeScreen` `onQaLabInteract` handler resolves the same focused agent as the set path; when `qaHoldByAgentId[qaAgent.agentId]` is already true it reuses the existing clear mechanisms on `officeTriggerState` -- `clearOfficeAnimationTriggerHold({ hold: "qa" })` first (the helper `handleQaDismiss` uses; it suppresses the current QA directive key so `reconcileOfficeAnimationTriggerState` cannot resurrect the hold from transcript history), then the same synthetic `"leave the qa lab"` reducer event the chat release path sends. No new dismissal state. Covered by the source guard in `tests/unit/pixelOfficeInteract.test.ts` and the behavioral composition test in `tests/unit/officeEventTriggers.test.ts`.
- Hierarchy labels (CR2-15, CR2-16): `OfficeScreen` passes `hierarchyState` to `PixelOffice2D`; the wrapper derives `role · team` labels into bridge state (`hierarchyLabelByAgentId`) and `PixelOfficeScene` renders them as a second line under the agent name (plate grows to fit). In 3D, the nameplate subtitle now combines instead of replaces: `role · team · gatewaySubtitle` when a team is set (34-char downstream clamp trims the tail), gateway subtitle alone when no team/profile.
- Tests: `tests/unit/pixelOfficeInteract.test.ts` covers the object->station mapping (including `qa_terminal -> qa_lab`), bridge dispatch for meeting and QA, the scene emission guard (shared mapping helper, no hardcoded `qa_lab` in the scene), source guards that `OfficeScreen` passes `onMeetingInteract`/`onQaLabInteract`/`onStandupArrivalsChange`/`hierarchyState` to the 2D office, the CR2-09 always-pending guard, and the CR2-15 label wiring (`tests/unit/officeHierarchyUi.test.ts` covers CR2-07/CR2-08/CR2-16).

### Remaining parity work (not done here)

1. QA immersive in 2D: intentionally not added (no new immersive screen per scope); QA in 2D is the hold-to-station behavior above, now with the click-toggle dismiss.
2. `pendingStandupRequest` still expires after 30s (`STANDUP_TRIGGER_MAX_AGE_MS` in `eventTriggers.ts`), so agents that take longer than that to reach their seats stop gathering — unchanged, shared with chat-intent standup in 2D.

### `pendingStandupRequest` gate (Task 3 decision: generalized)

Decision: the main-only gate is removed. `applyUserMessageTriggers` in `src/lib/office/eventTriggers.ts` previously set `pendingStandupRequest` only when `params.agentId === "main"`; it now sets it for any initiating agent whose user chat matches the standup intent.

Evidence:

- The reducer resolves the sender generically from the chat payload `sessionKey` (`resolveAgentIdForSessionKey`, `eventTriggers.ts:942-946`) and passes that `agentId` into `applyUserMessageTriggers` (`:961-967`). Every sibling directive in the same function (desk/github/qa/gym/call/text) keys off `params.agentId` with no main restriction; standup was the sole outlier.
- The pending payload carries no agentId and its consumer is generic: `OfficeStandupTriggerRequest` is `{ key, message, requestedAt }` (`eventTriggers.ts:83-87`), and the OfficeScreen pending effect dedupes on `key` via `lastStandupTriggerKeyRef` and passes only `message` to `triggerStandupMeeting`. Dedupe/expiry are unchanged: the key is `normalizeCommandText(message):nowMs` and reconcile expires requests older than `STANDUP_TRIGGER_MAX_AGE_MS`.
- No test encoded main-only as intentional session correlation: `tests/unit/officeEventTriggers.test.ts` used a main session for its happy-path standup case, and its replay test asserts transcript history alone never sets pending (reconcile never sets it, independent of the gate); no test asserted that a non-main sender is blocked. CR2-09 had already bypassed the gate for 2D meeting clicks by direct assignment, i.e. non-main initiation was already intended product behavior; the direct assignment is now redundant for that path but harmless (same shape, effect dedupe prevents a double start).
- New coverage: a non-main (worker/slack) sender sets pending with the same key shape, in `tests/unit/officeEventTriggers.test.ts` ("sets pendingStandupRequest for a non-main initiating agent").

Known pre-existing limitation (unchanged in kind by this decision): `triggerStandupMeeting` gates `canCallMeetings` on `resolveStandupInitiatorAgent()` (focused/selected/main/first in OfficeScreen) rather than the chat sender, because the pending payload carries no agentId. That mismatch already existed for main senders. Sender-based gating would require extending `OfficeStandupTriggerRequest` with `agentId` and threading it through the pending effect and the 2D direct-assignment site; tracked as a follow-up, out of scope here.
