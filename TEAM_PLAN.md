# Hermes3D Team Plan

> **Nomenclature (2026-12-12):** The main thread is the **COO (Chief Operating Officer)** — title COO, function Orchestrator (matches the gateway `demo-orchestrator`/orchestrator tool-loop naming). The user is **Founder/Owner (CEO)**. Department leads are Directors/Managers; "Team Leader" in Sprint 1-4 history below refers to the same COO role.

> COO (Orchestrator) = main thread (this OpenCode session). Subagent members = department agents below.
> Basis: Yggdrasil skill at `E:/packed/elegant-ui-motion/yggdrasil/SKILL.md` (3-phase process, 6 areas, 58 bundles, Honey protocol) + Hermes3D `docs/hierarchy-and-teams-spec.md`.
> Blueprint: `docs/visions/hermes3d-team.md`

```mermaid
graph TD
    User([User — owner]) --> Leader[COO (Orchestrator) — main thread · executive]
    Leader --> S[strategy/product-manager · manager]
    Leader --> A[architecture/architect · lead]
    Leader --> G[agents/agent-architect · lead]
    Leader --> E[experience/experience-lead · lead]
    Leader --> Q[verification/qa-lead · manager — QA gate]
    S --> S1[strategy/roadmap-analyst · member]
    A --> A1[architecture/platform-engineer · member]
    G --> G1[agents/gateway-engineer · member]
    E --> E1[experience/threejs-engineer · member]
    E --> E2[experience/pixel-office-engineer · member]
    Q --> Q1[verification/code-reviewer · contractor]
    Q --> Q2[verification/test-engineer · member]
    A1 -. review .-> Q1
    G1 -. review .-> Q1
    E1 -. review .-> Q1
    Q1 --> Q
    Q -. ready / not-ready .-> Leader
```

## Departments

| Department | Yggdrasil area | Bundle (verified local) | Lead | Members |
|---|---|---|---|---|
| strategy | Strategy & Market | agentic-bundle-aas-ai-product-evaluation-ops | strategy/product-manager | strategy/roadmap-analyst |
| architecture | Architecture & Scale | agentic-bundle-architecture-design | architecture/architect | architecture/platform-engineer |
| agents | Agent Systems | agentic-bundle-agent-architect | agents/agent-architect | agents/gateway-engineer |
| experience | User Experience | agentic-bundle-web-designer | experience/experience-lead | experience/threejs-engineer, experience/pixel-office-engineer |
| verification | Engineering & Verification | agentic-bundle-aas-qa-test-automation | verification/qa-lead | verification/code-reviewer, verification/test-engineer |
| revenue | Revenue Model | — | **HOLD** | No department until monetization is a real goal. Hermes3D is an MIT open-source frontend; inventing billing now would be padding. |

Agent definitions: `.opencode/agents/<department>/<role>.md` (IDs are the nested paths, e.g. `verification/code-reviewer`). Leads: mode all (spawn-scoped to own department), members: mode subagent spawn-locked; all inherit session model. See Sprint 4 firm standard.

## Dispatch protocol (COO (Orchestrator) rules)

1. Leader decomposes user request → assigns ONE department lead per workstream (parallel across departments, sequential inside one).
2. Leads/members work only in their owned paths (see each agent file). Cross-department handoff goes through the Leader, never peer-to-peer edits.
3. Workers: minimum code satisfying spec + exact metrics. Reviewers: `id · severity · file:line · one-line fix`, never suppressed.
4. QA gate: verification/qa-lead signs ready only after lint + typecheck + `test -- --run` + smoke evidence. Leader re-verifies before reporting done.
5. No commit/push without user approval. No .env edits, no token logging, no backend edits (gateway protocol is external).

## Operating cycle

Standup (Leader → leads) → Plan (strategy/architecture) → Build (members) → Review (code-reviewer) → QA gate (qa-lead) → Leader verifies + reports.

Demo loop for seeing the team's product: `npm run demo-gateway` (ws://localhost:18789) + `npm run dev` (http://localhost:3000), connect Studio as Demo backend.

## Sprint 1 (from department scouts, 2026 — foundations first)

1. verification: publish exact known-red baseline in `AGENTS.md`; add `test:ci`/`verify` scripts. **Evidence-corrected (2026-12-11 measured runs):** the scout premise was wrong — `agentChatPanel-*.test.ts` passes (5 files/28 tests, `onOpenSettings` is a current prop) and `RetroOffice3D.tsx` lints clean, so no fixes were needed there; the sole full-suite failure was `colorSemanticsGuard` (fixed by experience, Sprint 1 fix pass).
2. strategy: canonicalize docs (retire docs/office_sys duplicates), spec status ledger, reconcile VISION/roadmap/office-systems-roadmap. **DONE (2026-12-11):** ledger in `docs/spec-status.md`; priority reconciliation in `docs/roadmap.md`; divergent office_sys roadmap ported into canonical appendix and stubbed.
3. architecture: JS/TS settings parity tests; atomic settings writes; hermes-agent profile round-trip fix.
4. agents: adapter contract honesty (unsupported_method, handleMethod export for hermes adapter); harden /api/runtime/custom SSRF surface.
5. experience: builder-disconnect proof test + wiring decision; 2D parity for meeting/QA stations.

## Using the team in OpenCode

Ask the main thread e.g.: "Have verification/code-reviewer review the agents department changes" or "Dispatch architecture/platform-engineer to fix X". New sessions in E:\\3d load TEAM_PLAN.md via .opencode/opencode.jsonc instructions.

## Scope boundaries

- Not building: billing/revenue department (Hold), backend/Hermes itself, automatic org-chart optimization in the 3D office (that is the separate spec-only hierarchy feature — Sprint 2 candidate: implement OfficeTeam/AgentHierarchyProfile mirroring this plan in the office UI).
- Router suggestions rejected with reason: agentic-bundle-azure-ai-cloud (no Azure in stack), agentic-bundle-aas-web-app-builder folded into architecture as secondary Next.js reference instead of its own department.

## Sprint 1.5 + Sprint 2 (completed 2026-12-11)

- agents: bounded streaming response cap, manual-redirect 502 + client redirect:manual, manual 30s timeout (Node 20 safe), raw-body 1MiB cap before parse, distinct empty-allowlist 403 guidance, adapter fake-success mutating stubs -> unsupported_method, editor lead/manager selects.
- architecture: URL-scoped token fallback, JS/TS settings parity (profiles/lastKnownGood/env/case/default port), coordinator carries hierarchy, hierarchy caps + derived membership + reports-to cycle validation, quarantine chmod 0600.
- experience: 2D meeting works for non-main gateways, 2D standup arrivals reporting, 2D QA click via qa_terminal, 2D hierarchy nameplate labels, canCallMeetings standup gate (3 entry points), hierarchy save via coordinator with force-refetch-before-save, lead/manager persisted onto teams.
- strategy: spec-status hierarchy row updated with evidence, CHANGELOG Unreleased (breaking allowlist semantics documented).

### Remaining follow-ups (owned, not hidden)
- 2D standup board/immersive screens (3D-only today); 2D QA dismiss semantics.
- Hierarchy canDelegate/canApprove display-only (standup gate enforced; delegation/approval enforcement is a later slice).
- Builder map wiring (docs/office-builder-decision.md recommendation B now, A as ADR-gated Sprint 3).
- Streaming response cap: bounded reader (cap + one chunk retained).

## Sprint 3 (completed 2026-12-12)

- experience: 2D standup board overlay enabled, QA toggle dismiss (trigger-hold targeted, active QA agent), standup sender agentId threaded and gated (canCallMeetings), subtitle clamp 20->34, builder occupancy-safe merge + focus refetch.
- agents: per-approval canApprove gate (approval.agentId), loaded-aware fail-closed approvals with Deny exempt, parent resolve handler gated, spawn gate initiator proxy (main-like) with submit recheck + modal close on flip.
- architecture: builder desk mapping helper + ADR (docs/adr-builder-wiring.md, updated 2026-12-12).
- strategy: spec-status/CHANGELOG corrected to grep-verified enforcement claims (no office-screen approval-gating overclaim).

### Remaining follow-ups (Sprint 4 candidates)
- Full builder furniture/layout wiring into /office (desk-assignment slice landed; seatAnchor/facing geometry + PixelOffice2D seating parity pending).
- True live-layout desk universe (custom-layout desks without settings holders).
- Chat-text delegation is gateway-side and not hierarchy-gated; canReview flag display-only.
- 2D standup board speaker flow parity beyond overlay enablement (arrivals + board present).

## Sprint 4 (completed 2026-12-12)

- experience: department offices in 3D (stable desk clusters per department near place anchors, migration-flagged ensure), department seating fill after builder merge (occupancy-safe, excludes dept desks from builder zip), Departments panel in the office roster, departments module (roster + member guidelines generator) and spawn-order helpers.
- agents: demo gateway department-lead roster (demo-lead-<dept>), spawn-by-order UI from roster leads (packet -> create modal prefill -> profile apply on submit -> guidelines+task delivered to created agent), stale-packet lifecycle fixes, adapter agents.update label refresh.
- architecture: validated single department resolver in hierarchy.ts, corporate firm model doc (docs/corporate-firm-model.md) with authority matrix and spawn protocol.
- verification: firm agent-file guards (modes, own-department spawn permission sets, charter anchors), department guidelines/spawn tests, spawn lifecycle guards.
- firm standard: all 12 .opencode agent files rewritten - department charter, numbered Member Rules, authority flags, reporting line, spawn protocol; leads mode:all spawn-scoped to own department, members mode:subagent spawn-locked. OpenCode constraint honored: subagents cannot spawn subagents, so a lead running as primary spawns directly (Path A) and a spawned lead sends its spawn packet to the COO (Orchestrator) who spawns on its order (Path B, logged in packet).

### Remaining follow-ups (Sprint 5 candidates)
- Full builder furniture/layout port into /office + PixelOffice2D seating parity + seatAnchor/facing geometry.
- True live-layout desk universe for custom layouts (current universe: renderer default desks union settings keys).
- Chat-text delegation gateway-side gating; canReview enforcement surface (display-only today).
- AgentCreateModal role/description fields for spawn packets (banner + chat delivery landed instead).

## Sprint 5 (completed 2026-12-12)

- COO nomenclature: main thread title is COO (Chief Operating Officer), function Orchestrator (demo-orchestrator id retained for protocol compat, display role COO (Orchestrator)); User is Founder/Owner (CEO).
- HQ expansion: 3D canvas 1800->2400 east wing (agents/architecture clusters relocated, local floor/camera/snapshot derived from CANVAS_W), Pixel HQ 56->68 cols east wing with Agents/Architecture zones, signature-match relocation migration v2 for persisted layouts, astar reachability tests.

## Sprint 6 (completed 2026-12-12)

- Department rooms: each department has its own enclosed room in 3D (strategy, experience, agents, architecture clusters walled with door gaps + lead desk inside; verification room is the QA lab with lead desk inside) and the COO (Orchestrator) has a separate executive office (coo-office). Pixel HQ mirrors all six rooms (east wing stacked COO/agents/architecture, west strategy/experience partitions, qa-lab verification room).
- Seating: dept leads prefer their in-room lead desk, COO candidate prefers coo-office-desk, members fill in-room cluster desks; builder/settings precedence preserved, occupancy-safe.
- Reachability: strict BFS/astar tests from ROAM origin to lead+member seats (strategy desk-1/3 and verification member pockets remain pre-existing pad-sealed pockets documented in tests; verification lead reachable via new QA east-wall gap in fresh layouts).

### Remaining follow-ups (Sprint 7 candidates)
- Full builder furniture/layout port into /office + PixelOffice2D department seating assignment (pixel rooms are map-level today).
- True live-layout desk universe for custom layouts; persisted-layout QA corridor applies to fresh/legacy layouts (current-signature layouts keep sealed walls).
- Chat-text delegation gateway-side gating; canReview enforcement surface.
- 2D standup speaker-flow parity beyond board enablement.

## Sprint 7 + 7.5 (completed 2026-12-12)

- Uniform equal department rooms: one 360x280 template (lead desk NW, member 2x2, shelf/plant/lamp, south door) for all five departments in an east quarter (CANVAS_W 3600), COO office same shell south-center; Pixel HQ 92 cols with uniform 12x11 east rooms.
- Names: every demo agent is FirstName (Title) - Avery (COO), Mika (Lead Architect), Theo (Agents Lead), Sana (Strategy Lead), Lena (Experience Lead), Omar (Verification Lead), Ivy (Researcher), Rune (Builder); ids unchanged.
- Auto-roles: withDemoAgentProfiles synthesizes hierarchy profiles for all 8 demo agents (explicit profiles win); AgentEditorModal initializes role/team/reports-to from suggestedDemoProfile when no explicit profile, resyncs when explicit profile arrives late.
- Lead-set spawn characteristics: spawn packet carries roleClass/title/characteristics chosen by the department lead in the Agents-page packet form (lead-class spawns restricted to owner/executive); applied as hierarchy profile + best-effort title on create, delivered to the spawned agent by chat. Submit recheck runs before gateway create.

### Remaining follow-ups (Sprint 8 candidates)
- Full builder furniture/layout port into /office + PixelOffice2D department seating assignment (pixel rooms map-level).
- True live-layout desk universe for custom layouts; persisted QA corridor fresh/legacy only.
- Chat-text delegation gateway-side gating; canReview enforcement surface.
- Seat snap exemptions (14 seats snap 3-4 cells) - furniture spacing tightening.

## Sprint 8 (completed 2026-12-12)

- OpenCode runtime mode for Hermes3D: `server/opencode-adapter.js` translates the gateway WS protocol to a local `opencode serve` (autostart, loopback-only), 15 firm agents mapped with display names (Avery (COO) default), sync-then-emit chat with stale-reply guard, atomic session registry.
- First-class Studio backend mode `opencode`: settings/gateway hello/chat routing treat it as WebSocket gateway (not custom HTTP), OpenCode backend button in connect screens, firm auto-profiles for sanitized dept-role ids (Departments panel + seating resolve leads), COO candidate includes `build`.

## Sprint 8.5 (completed 2026-12-12)

- Firm model policy: `gateway.firmModel` Studio setting enforced by the OpenCode adapter for every new session (explicit configured model wins, unconfigured firm model safely ignored); spawn packets carry lead-chosen model (form select from configured models, submit-time recheck, profile application, banner + chat delivery); hierarchy profiles carry optional per-agent model override, editor shows inherited firm model and preserves explicit overrides.

## Sprint 9 (completed 2026-12-12)

- Audio (PR46 equivalent): conversation chatter murmur and messaging-booth tones/ring/voice disabled in 3D office (no unconditional audio left); voice synthesis bypassed when disabled or no ElevenLabs key (no network call, silent skip; no MiniMax).
- Gateway adapters (PR45 equivalents): OpenCode adapter gains persisted custom agents, real sandboxed agents.files.*, persistent config store; Hermes adapter gains persisted agents/files/config, sandboxed FS tools in its tool loop, and profile/COMPANY/skills prompt assembly. Workspace validation, realpath containment, team-tool caller allowlist, atomic+quarantined persistence, sticky bare-id model reporting.
- Model selector stickiness: OfficeScreen model/thinking changes now call sessions.patch (previously local-state only, reset on hydration to firm first entry); preview model consumed in hydration; canonical composite agent.model normalization.

## Sprint 9.5 (completed 2026-12-12)

- Session persistence in the office UI: the OpenCode adapter already kept one persisted session per agent, but /office never loaded chat history on open/reload (only the Agents page wired the runtime-sync controller), so every reload rendered an empty greeting over the live session. OfficeScreen now runs the full history sync when the focused chat agent opens (bounded attempts per session/epoch, one retry), and Load-more refetches with a larger limit. Explicit New-session//new//reset remains the only fresh-start path. Live-verified across page reload and adapter restart with the same session id.

## Sprint 10 (completed 2026-12-12)

- Reasoning efforts per model: OpenCode variants (ids with a reasoningEffort setting) are extracted by the adapter and forwarded in models.list; the office selector offers exactly the selected model's efforts (including max/none where offered) and hides for variant-less models; backends without variant reporting keep the legacy list. Selected effort is applied as the OpenCode model variant by sessions.patch/chat.send (validated against the model's list), and per-session model/thinking settings persist atomically (opencode-adapter-session-settings.json) and restore via sessions.list/preview across restarts.
- Latency: 60s TTL + in-flight dedupe caching for the agent directory and model catalog, no redundant per-send model POST (registry modelSignature), and chat.send transcript fetches bounded to ?limit=50. Rust Anything analyze run for the delay question: server/ unit readiness 0/bridgeable 0 (async I/O); costs are round trips + generation time, not JS CPU, so no port - caching/bounding fixes shipped instead. SSE streaming translation remains a follow-up (replies still arrive in one delta at generation end).

## Sprint 10.5 (completed 2026-12-12)

- Exclusive firm model: gateway.firmModel is now opencode/muse-ember-1.1-free on this instance and the OpenCode adapter treats a configured firm model as the ONLY model - models.list returns just it, chat.send always uses it (superseding explicit per-session model wins), and sessions.patch rejects other models with not_found. Reasoning effort still varies per agent as a variant of the firm model. Live-verified: picker shows only Muse Ember 1.1 Free for Theo and for a never-chatted agent (Mika), whose first reply ran on it.
