# Hermes3D Team: Yggdrasil Blueprint

> "A 3D office that makes AI agents visible — now run by a visible team itself: main thread as COO (Orchestrator), five departments as subagents, QA as the signing gate."

## 1. Current State & Foundations

Hermes3D (E:/3d) is a Next.js 16 / React 19 / TypeScript frontend: custom Node server (server/index.js) with same-origin gateway WS proxy, Three.js 3D office (RetroOffice3D.tsx, 7656 lines) + Phaser 2D pixel office, bundled Hermes/demo gateway adapters speaking one WS protocol. Installed and running in demo mode (localhost:3000 + demo gateway ws://localhost:18789).

Strengths: explicit architecture contract (ARCHITECTURE.md), extensive spec suite (docs/*-spec.md), Honey-compatible test tooling (vitest/playwright/doctor/smoke), demo gateway as a protocol fixture.

Weak foundations found by 5 department scouts:
- Red/ambiguous baseline: 1 lint error (RetroOffice3D.tsx), stale onOpenSettings in 5 test files, unnamed "few pre-existing failures", no CI/unified verify script.
- Doc drift: docs/office_sys/* duplicate docs/*-spec.md; divergent 487-line roadmap copy; three unreconciled priority sources.
- Settings drift: JS (server/studio-settings.js) vs TS (settings-store.ts/paths.ts) resolution duplicated; non-atomic writes; hermes-agent profile dropped in merge.
- Adapter honesty: unknown methods fake success; hermes adapter untestable monolith; install/remove trust LLM replies unverified; custom-runtime proxy SSRF surface.
- Experience split: builder map never rendered at /office; 2D office lacks meeting/QA parity; dual desk-assignment sources.

> **Baseline superseded 2026-12-11 (annotation — original scout text above retained, not rewritten):** Measured baseline recorded in `AGENTS.md` (2026-12-11): `npm run lint` passes (exit 0) with 0 errors and 9 warnings (no `RetroOffice3D.tsx` error was present in that run); `npm run typecheck` passes (exit 0), including `agentChatPanel-*.test.ts` — `onOpenSettings` is a current optional prop of `AgentChatPanelProps` in `src/features/agents/components/AgentChatPanel.tsx`, not a stale prop; full test run (`npx vitest run`): 183 of 184 test files passed, 1223 of 1224 tests passed, with the sole failure at that time being `tests/unit/colorSemanticsGuard.test.ts` > "blocks raw hue utility classes in color-owned UI files" (4 amber-class offenders in `GatewayConnectScreen.tsx`), since fixed in Sprint 1.

| User-Specified Detail / Constraint | Status | How the Design Honors It |
|---|---|---|
| COO (Orchestrator) = main thread | **Honored** | Leader is the primary OpenCode session; all subagents report to it, none spawn subagents |
| Subagent members + departments | **Honored** | 5 departments × lead+members as .opencode/agents/<dept>/<role>.md |
| Yggdrasil as basis | **Honored** | 3-phase process, 6 areas mapped, bundles verified locally, blueprint in docs/visions/ |
| Frontend only (repo AGENTS.md) | **Respected** | Gateway protocol/Hermes API treated as external contracts in every agent file |

## 2. The Potential

Hermes3D becomes self-demonstrating: the same hierarchy it visualizes (owner → executive → managers/leads → members, departments determine domain, teams determine working group) is the hierarchy that builds it. Sprint 2 can implement the spec-only OfficeTeam/AgentHierarchyProfile in the office UI mirroring this plan, so the 3D office shows the real dev org.

## 3. Directions Considered

| Direction | Scope Added | What It Buys | Cost / Risk | Decision |
|---|---|---|---|---|
| **Deepen foundations** | Baseline burn-down, doc canonicalization, settings parity, adapter contracts, SSRF hardening | Regressions become visible; later scope stops breaking | Slower visible progress for 1 sprint | **Pursue first** |
| **Grow: implement hierarchy in office UI** | OfficeTeam/AgentHierarchyProfile persistence + titles/teams UI (hierarchy-and-teams-spec V1) | Office reflects real team; spec becomes product | Needs foundations (settings/store) stable first | Pursue Sprint 2 |
| **Grow: revenue department** | Billing/pricing bundles | None today — MIT OSS frontend, no users to monetize | Manufactured scope | **Hold / rejected now** |
| **Hold / stay small** | Plan only, no agents | Zero cost | Team never materializes | Rejected — user asked to set it up |

Chosen direction wins because scouts proved the base cannot carry more scope reliably (red baseline, drift) — deepen first, then grow the hierarchy branch.

## 4. Connections & Overlooked Opportunities

- **Reusable:** demo gateway = protocol fixture for agents dept tests; places.ts = single place contract for both renderers; hermes3doctor-core = verification dept gate tooling.
- **Adjacent:** multi-agent beta presence endpoint (second office) maps onto department leads reporting to Leader.
- **Unserved:** hierarchy spec has 0 implementation — the gap this team plan mirrors externally before building internally.
- **Compounding:** parity tests (settings, adapters) make every later sprint cheaper.

## 5. The 6 Areas of Development

### Strategy & Market — department: strategy
Positioning: dev team for an OSS 3D agent office. Value measured by spec ledger accuracy + roadmap reconciliation, not features invented.

### Architecture & Scale — department: architecture
Event/gateway contract stays external; Studio settings + proxy owned here; ADR for every structural decision.

### Agent Systems — department: agents
Supervisor = COO (Orchestrator, main thread). Workers = gateway-engineer + adapter owners. Tool layer = gateway protocol adapters + packaged skills.

### User Experience — department: experience
Rich motion preserved (no reduced-motion downgrades); 3D/2D parity is the measure.

### Revenue Model — **already sufficient — no change proposed**
Hold with reason above. Revisit only on explicit user goal.

### Engineering & Verification — department: verification (Hermes3D QA Department)
Gate invariants: green lint/typecheck/tests/smoke before "done"; reviewer findings never suppressed.

## 6. Selected Bundles

| Area | Bundle | Key Skills | Why |
|---|---|---|---|
| Strategy | agentic-bundle-aas-ai-product-evaluation-ops | product-manager, agent-evaluation | Router pick (score 89); matches roadmap/spec evaluation work |
| Architecture | agentic-bundle-architecture-design | patterns, ADRs | Owns settings/proxy trust-boundary decisions |
| Agent Systems | agentic-bundle-agent-architect | ai-agents-architect, langgraph, agent-memory-systems | Router #1 (score 153); supervisor/worker design |
| Experience | agentic-bundle-web-designer | 3d-web-experience, ui-ux-pro-max | Three.js/3D office craft (indie-game-dev secondary) |
| Verification | agentic-bundle-aas-qa-test-automation | verification-before-completion, e2e-testing-patterns | QA gate + doctor/smoke discipline |

All verified present under E:/packed/elegant-ui-motion/yggdrasil/bundles/. Rejected: agentic-bundle-azure-ai-cloud (no Azure in stack), agentic-bundle-aas-web-app-builder as standalone dept (folded into architecture secondary).

## 7. Architecture & Topology

```mermaid
graph TD
    User([User / owner]) --> Leader[COO (Orchestrator) — main thread]
    Leader --> Strategy[strategy]
    Leader --> Arch[architecture]
    Leader --> Agents[agents]
    Leader --> Exp[experience]
    Leader --> QA[verification — QA gate]
    Arch --> Server[server/index.js + gateway-proxy]
    Agents --> Adapters[hermes/demo adapters + skills]
    Exp --> Office[3D RetroOffice3D + 2D PixelOffice2D]
    QA -. verifies .-> Server
    QA -. verifies .-> Adapters
    QA -. verifies .-> Office
    Server --> Gateway[(Hermes gateway — external)]
```

## 8. Engineering & Verification Invariants

- Verification-before-completion: lint · typecheck · test -- --run · smoke:dev-server · doctor -- --json, exact counts reported.
- Secrets: .env never edited by agents; tokens never logged; allowlists fail-closed in production.
- Decision traceability: ADRs in docs/ for profile/settings/protocol changes.

## 9. Visual & Interaction Direction

Unchanged product direction: rich dynamic 3D/2D office motion, places.ts as single contract, no reduced-motion fallbacks, no static snapshots.

## 10. Scope Boundaries

- Revenue/billing department — Hold: no monetization goal exists; adding it would be indiscriminate growth.
- Backend/Hermes runtime — excluded: repo AGENTS.md forbids it; protocol is read-only contract here.
- Office-UI hierarchy implementation — deferred to Sprint 2: needs stable settings/store foundations first.
- Copying Yggdrasil's 58 bundles into this repo — excluded: referenced by absolute local path; repo stays the Hermes3D frontend.

## 11. Path There

| Milestone | What It Delivers | Dependencies | What Proves It Works |
|---|---|---|---|
| 1. Foundations (Sprint 1) | Green baseline, canonical docs, settings parity, adapter contracts, SSRF hardening | This plan | verify green; parity/contract tests pass |
| 2. Hierarchy branch | OfficeTeam/AgentHierarchyProfile in office UI per spec V1 | Milestone 1 store stability | Titles/teams visible; delegation rules in UI tests |
| 3. Second-office mirror | Remote department presence via multi-agent beta | Milestone 2 | Second office renders remote leads read-only |

First concrete step today: verification dept baseline run (max 1 command chain) + strategy doc canonicalization — Leader dispatches on user go.
