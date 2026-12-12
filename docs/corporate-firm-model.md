# Hermes3D Corporate Firm Model

> The department structure defined in `TEAM_PLAN.md` (COO (Orchestrator) + five
> departments) is mirrored inside the Hermes3D office itself: hierarchy team
> ids already equal department ids (`DEFAULT_OFFICE_TEAMS` in
> `src/lib/office/hierarchy.ts`), and each department has a demo lead agent
> (`demo-lead-<department>`). This document is the firm model both sides follow.

## 1. Firm overview

The firm has one owner, one executive, five department leads, and department
members:

**User (owner) -> COO (Orchestrator) (main thread, executive) -> 5 Department Leads
(managers/leads) -> Members**

- **User — owner.** Sets goals, approves the work, receives the final report.
  No commit/push without user approval.
- **COO (Orchestrator, main thread) — executive.** The primary OpenCode session. Owns
  decomposition, cross-department handoff, the spawn relay for subagent leads
  (see section 4), final verification, and reporting to the User. Department
  leads never edit across departments; handoff goes through the Leader.
- **Department Leads (managers/leads).** One per department (strategy,
  architecture, agents, experience, verification). Each lead owns its
  department charter, assesses capacity, issues spawn orders to its members,
  and reviews member output before it goes to verification.
- **Members.** Engineer/analyst roles inside one department. Work only in
  their owned paths, follow their member guidelines (section 5), and report
  to their department lead.
- **Verification — internal QA/compliance gate.** Verification is a department
  like the others, but it additionally acts as the firm's internal
  QA/compliance gate: every workstream routes through code review and tests
  there, and `verification/qa-lead` signs a workstream ready or not-ready
  back to the COO (Orchestrator). Only the Leader may then report it done to the User.

## 2. Org chart

```mermaid
flowchart TD
    User["User<br/>(owner)"]
    Leader["COO (Orchestrator) — main thread<br/>(executive)"]
    User --> Leader

    subgraph strategy[D1 · strategy — meeting_room · #f59e0b]
        LeadS["Strategy Lead<br/>demo-lead-strategy<br/>(strategy/product-manager)"]
        MemS["roadmap-analyst"]
        LeadS -->|"spawn order"| MemS
    end
    subgraph architecture[D2 · architecture — server_room · #2563eb]
        LeadA["Architecture Lead<br/>demo-lead-architecture<br/>(architecture/architect)"]
        MemA["platform-engineer"]
        LeadA -->|"spawn order"| MemA
    end
    subgraph agents[D3 · agents — server_room gateway bay · #9333ea]
        LeadG["Agents Lead<br/>demo-lead-agents<br/>(agents/agent-architect)"]
        MemG["gateway-engineer"]
        LeadG -->|"spawn order"| MemG
    end
    subgraph experience[D4 · experience — jukebox studio · #ec4899]
        LeadE["Experience Lead<br/>demo-lead-experience<br/>(experience/experience-lead)"]
        MemE1["threejs-engineer"]
        MemE2["pixel-office-engineer"]
        LeadE -->|"spawn order"| MemE1
        LeadE -->|"spawn order"| MemE2
    end
    subgraph verification[D5 · verification — qa_lab · #22c55e · QA gate]
        LeadV["Verification Lead (QA gate)<br/>demo-lead-verification<br/>(verification/qa-lead)"]
        MemV1["code-reviewer (contractor)"]
        MemV2["test-engineer"]
        LeadV -->|"spawn order"| MemV1
        LeadV -->|"spawn order"| MemV2
    end

    Leader --> LeadS
    Leader --> LeadA
    Leader --> LeadG
    Leader --> LeadE
    Leader --> LeadV

    Leader -.->|"via COO (Orchestrator) when lead is subagent<br/>(spawn relay, Path B)"| MemS
    Leader -.->|"via COO (Orchestrator) when lead is subagent"| MemA
    Leader -.->|"via COO (Orchestrator) when lead is subagent"| MemG
    Leader -.->|"via COO (Orchestrator) when lead is subagent"| MemE1
    Leader -.->|"via COO (Orchestrator) when lead is subagent"| MemV2

    LeadS -.->|"reviewed work"| LeadV
    LeadA -.->|"reviewed work"| LeadV
    LeadG -.->|"reviewed work"| LeadV
    LeadE -.->|"reviewed work"| LeadV
    LeadV -->|"ready / not-ready sign-off"| Leader
```

Solid arrows are reporting/spawn-order lines. Dashed arrows are the two
relays: reviewed work flows to the verification gate, and when a department
lead is running as a subagent the spawn itself is relayed through the Team
Leader (section 4, Path B) with the lead's packet unchanged.

Department of a given agent and its resolved lead are looked up in
`src/lib/office/hierarchy.ts`: `departmentOfAgentId` (profile
`departmentId` ?? `teamId`), `resolveDepartmentLeadId` (team
`leadAgentId` ?? manager profile in the department ?? lead profile,
deterministic), and `isDepartmentLead`.

**Auto-roles for the known demo roster.** `suggestedDemoProfile(agentId)`
(`src/lib/office/departments.ts:191`) returns a draft for the 8 known demo
ids (orchestrator executive/nulls; `demo-lead-<dept>` manager reporting to
`demo-orchestrator`; `demo-researcher` member/strategy -> `demo-lead-strategy`;
`demo-builder` member/experience -> `demo-lead-experience`) and `null` for
non-demo or invalid-department ids. `withDemoAgentProfiles(state, agentIds)`
(`:239`) synthesizes those drafts only for ids lacking an explicit profile
(`:259`), then fills empty team `leadAgentId`s; the old lead-only name is a
deprecated alias delegating to it (`:295`). In the editor,
`HierarchyAssignmentPanel` seeds role/team/reportsTo from
`suggestedDemoProfile` only when no explicit profile exists — explicit
always wins (`src/features/agents/components/AgentEditorModal.tsx:146`-`:158`) —
and authority flags still derive from the effective role (`:163`).

## 3. Authority matrix

The four hierarchy flags are **derived from role** by
`hierarchyFlagsForRole` in `src/lib/office/hierarchy.ts` (stored flags are
never trusted; unknown roles fall back to member). `spawn` is not a hierarchy
flag — it is protocol behavior (section 4), listed here so the class
boundaries are explicit.

| Role class | canDelegate | canReview | canApprove | canCallMeetings | spawn |
|---|:---:|:---:|:---:|:---:|---|
| owner | yes | yes | yes | yes | yes — orders any department |
| executive (COO (Orchestrator)) | yes | yes | yes | yes | yes — any department, direct, plus relay for subagent leads (Path B) |
| manager (department lead) | yes | yes | no | yes | yes — only the resolved department lead (resolveDepartmentLeadId), own department, Path A or B; non-resolved manager: no |
| lead (department lead / senior member) | yes | yes | no | yes | yes — only the resolved department lead (resolveDepartmentLeadId), own department, Path A or B; non-resolved lead: no |
| member | no | no | no | no | no — works its packet, reports to lead |
| contractor (e.g. code-reviewer) | no | no* | no | no | no — assigned reviews only |
| intern | no | no | no | no | no — supervised tasks only |

* Reviewing is the contractor's assigned output (findings routed to the
lead/QA gate), not a `canReview` authority flag over other agents' work.

Notes:

- In the Hermes3D office UI, three flags have enforcement surfaces:
  `canCallMeetings` gates standups (`canInitiateStandup` in
  `OfficeScreen.tsx`), `canApprove` gates approvals (per-approval card in
  `AgentChatPanel.tsx` and the Agents page parent resolve handler in
  `AgentsPageScreen.tsx`), and `canDelegate` gates the spawn controls UI
  (`AgentsPageScreen.tsx` create-agent spawn; `canLeadSpawn(state, leadId, departmentId, roleClass)` in
  `src/lib/office/departmentSpawn.ts:70`, where a lead-class `roleClass` —
  `lead`, plus manager/owner/executive aliases via `departmentRoleClassForRole` —
  is denied at `:82`-`:84` unless the spawner profile role is owner/executive,
  so only owner/executive may spawn a lead). Managers/leads deliberately get
  `canApprove: false` — approval authority stays with owner/executive.
- `canReview` is **display-only**: derived from role by
  `hierarchyFlagsForRole` (`src/lib/office/hierarchy.ts`) and shown in the
  `AgentEditorModal` authority flag rows, with no gating consumer in
  `src/` (grep: derivation, the `resolveMemberGuidelines` passthrough, and
  that display only). The flag fields on the `resolveMemberGuidelines`
  result are likewise informational display copies — enforcement, where
  it exists, reads the profile at the three surfaces above, not the
  guidelines object. None of the four flags are OpenCode permissions.

## 4. Spawn-by-order protocol

1. **Leader assigns outcome.** The COO (Orchestrator) decomposes the user request and
   assigns one outcome per workstream to a department lead.
2. **Lead issues a spawn order packet.** The lead assesses capacity and issues
   a packet containing: roleClass, title,
   characteristics, role, task, owned paths, a guidelines reference
   (section 5), and acceptance tests. In the office UI the packet is
   `SpawnOrder` (`src/lib/office/departmentSpawn.ts:22`-`:28`, options at
   `:35`-`:38`; defaults at `:100`-`:112` — title `<Department> Member`,
   characteristics falls back to the task), shown in the spawn banner
   (`AgentsPageScreen.tsx:2268`-`:2270`), applied best-effort as the new
   agent's title via `agents.update` role (`AgentsPageScreen.tsx:1193`-`:1198`),
   and delivered to the created agent by chat (`AgentsPageScreen.tsx:1276`-`:1278`
   plus guidelines). Minimum code satisfying the spec, exact
   metrics, single-run tests.
3. **Execution.**
   - **Path A — lead is primary.** A lead running as a primary session
     (`mode: all` in OpenCode) spawns its own-department members directly;
     per-agent permission scoping in the agent file bounds what members may
     edit.
   - **Path B — lead is a subagent.** A lead spawned as a subagent cannot
     spawn (OpenCode platform constraint: subagents cannot launch subagents).
     Its packet goes to the COO (Orchestrator, main thread), who spawns the member
     with the same packet. The relay is recorded as a spawn log entry in the
     packet, so the member's instructions and accountability line are
     unchanged.
4. **Member executes and reports.** The member works only its owned paths,
   runs its acceptance tests, and reports results to its lead.
5. **Lead reviews, verification gates.** The lead reviews the member's work
   and routes it to verification: `code-reviewer` -> `test-engineer` ->
   `qa-lead` gate (ready / not-ready).
6. **Leader verifies and reports.** The COO (Orchestrator) re-verifies the evidence
   and reports to the User. No commit/push without user approval.

### Honest constraint: what enforces what

- **Platform-enforced (OpenCode):** agent `mode` (subagent cannot spawn
  subagents, cannot spawn further agents) and per-agent file permissions
  (owned-path edit allowlists, deny lists for `.env`, shell restrictions).
  Path A vs Path B exists because of this platform rule, not by preference.
- **Protocol-enforced (firm discipline, not the platform):** spawn packet
  contents (role, task, owned paths, guidelines ref, acceptance tests),
  the Path B spawn log, reporting lines, and the verification gate sequence.
  Nothing in OpenCode checks that a packet is complete; leads and the Leader
  are accountable for it.
- **Hermes3D UI-gated (hierarchy flags):** inside the office product itself,
  `AgentHierarchyProfile` flags derived from role gate the standup controls
  (`canCallMeetings`), approval actions (`canApprove`, per-approval
  `agentId`), and spawn controls (`canDelegate`). These are enforced by the office
  coordinator/UI code — they mirror the firm protocol for demo agents; they
  do not constrain real OpenCode sessions. `canReview` is the exception:
  display-only (derived and shown in `AgentEditorModal`, no gating consumer
  in `src/`), and the flag fields returned by `resolveMemberGuidelines` are
  informational copies, not enforcement inputs.

## 5. Guidelines system

Guidelines reach a member through two surfaces that are **not** verbatim
mirrors of each other:

- **Generator surface (UI roster display):** `resolveMemberGuidelines` /
  `guidelinesForRole` in `src/lib/office/departments.ts` builds numbered
  `1.x` rules from the department charter in `OFFICE_DEPARTMENTS` plus the
  role-class rules. `departmentRoster` surfaces those `.rules` in the UI
  roster (`OfficeScreen.tsx`, `AgentsPageScreen.tsx`), and `buildSpawnOrder`
  (`src/lib/office/departmentSpawn.ts`) embeds `guidelinesForRole` output in
  the spawn packet. Its flag fields are informational display copies
  (section 3).
- **Agent-file surface (agent-facing authored rules):** the `## Member Rules`
  section of each agent file under `.opencode/agents/<department>/<role>.md`
  is authored per role (owned paths, reporting line, spawn protocol,
  boundaries), numbered `2.x`, under an expanded `## Department Charter`
  line. A member spawned in any way (Path A or B) carries these rules
  because they are in its agent file, not because they were rendered from
  the generator.

The two surfaces are anchored by the same department charter text — the
`OFFICE_DEPARTMENTS` charters (e.g. "Priorities, roadmap, and standups",
"QA gate and compliance") and the matching `Charter:` lines in the agent
files carry the same charter phrase, expanded there with the department
mission. Verification tests anchor that charter on each side separately:
`departments.test.ts` / `departmentGuidelines.test.ts` pin the generator
charter strings and the `1.1 Department charter (...)` output, while
`firmAgentFiles.test.ts` requires the `Department Charter` and
`Member Rules` sections in every agent file; no test asserts the two rule
bodies are identical. Keeping the charter phrases in step when a charter
changes remains a review duty (code-reviewer); divergence between the
rule bodies is authored per surface, not a failed mirror.

## 6. Department charters

| Department | Mission | Owns | Place / office area | Lead agent id | Members |
|---|---|---|---|---|---|
| strategy | Priorities, roadmap, standups: what the firm builds next and in what order | Spec-status ledger, canonical roadmap/changelog, vision docs, doc canonicalization | meeting_room · #f59e0b | demo-lead-strategy (strategy/product-manager) | strategy/roadmap-analyst |
| architecture | Runtime, settings, and the trust boundary: how the app runs and what it may touch | Custom server (`server/index.js`), gateway proxy, Studio settings store, ADRs | server_room · #2563eb | demo-lead-architecture (architecture/architect) | architecture/platform-engineer |
| agents | Gateway adapters, packaged skills, and delegation: how agents talk to Hermes3D | Hermes/demo gateway adapters, skill loading, delegation protocol surface | server_room (gateway bay) · #9333ea | demo-lead-agents (agents/agent-architect) | agents/gateway-engineer |
| experience | The 3D/2D office experience: the visible product | `RetroOffice3D.tsx`, `PixelOffice2D`, shared place/layout contracts (`places.ts`) | jukebox studio · #ec4899 | demo-lead-experience (experience/experience-lead) | experience/threejs-engineer, experience/pixel-office-engineer |
| verification | QA gate and compliance: nothing is done until it is verified | Lint/typecheck/test evidence, code review, smoke/doctor gates, ready/not-ready sign-off to the Leader | qa_lab · #22c55e | demo-lead-verification (verification/qa-lead) | verification/code-reviewer (contractor), verification/test-engineer |

## 7. HQ layout — uniform department rooms and the COO office (Sprint 7, landed; supersedes Sprint 6 room rects)

Every department and the COO (Orchestrator) share one equal 360x280
room from a single template in a new east quarter. The contract is
`roomId` + `leadDeskId` per department and the `COO_OFFICE` export in
`src/lib/office/departments.ts:42` (strategy), `:51` (architecture),
`:60` (agents), `:69` (experience), `:78` (verification —
`room-verification`, the east uniform room), and `:84` (COO office).
3D: `CANVAS_W` 3600 (`src/features/retro-office/core/constants.ts:31`),
`UNIFORM_ROOM_W`/`UNIFORM_ROOM_H` 360x280
(`src/features/retro-office/core/furnitureDefaults.ts:576`-`:577`),
origins at `:583`-`:587` plus COO at `:590`, and
`DEPARTMENT_ROOM_RECTS` / `COO_OFFICE_ROOM_RECT` at `:1272` / `:1287`
(built by `uniformRectFromOrigin`). Origins (60px corridors,
`:490`-`:494`): north row y40 — strategy x1820, experience x2240,
agents x2660; south row y400 — architecture x1820, COO x2240,
verification x2660. One shared `buildUniformRoomItems` (`:1507`)
builds every room identically: perimeter walls with a south door
(gap start +114 at `:1491`, wall call at `:1538`), rug, lead desk NW
at +24,+20 (`:594`), member desks 2x2 at +24/+166,+110/+190
(`:595`-`:600`), bookshelf east wall +302,+110 (50x60, `:1550`-`:1556`),
plant NE +320,+20 (`:1557`-`:1561`), lamp SW +20,+238
(`:1562`-`:1566`); the COO room uses the same shell with a 130-wide
desk (`UNIFORM_COO_DESK_W` at `:1492`, applied at `buildAllUniformRoomItems`
`:1596`-`:1602`) plus two visitor chairs (`:1567`-`:1582`). Rooms are
added flag-gated by `hermes-office-uniform-rooms-migration-v1`
(`src/features/retro-office/core/constants.ts:15`-`:16`) through
`ensureOfficeUniformRooms` (`furnitureDefaults.ts:1737`; the Sprint 6
ensure names delegate to it at `:1758`-`:1771`), chained in
`RetroOffice3D` (`src/features/retro-office/RetroOffice3D.tsx:2543`,
mark-applied at `:3321`). Verification's department room is the east
uniform `room-verification`; the west QA lab remains a lab facility,
not the department room (the Sprint 6 QA-lab department placement is
superseded by the migration relocation). Builder fallback canvas is
widened to the same 3600x720 local canvas: `createStarterOfficeMap({ width: 3600, height: 720 })`
at `src/app/office/builder/page.tsx:9`-`:13`, where
`LOCAL_OFFICE_CANVAS_WIDTH = CANVAS_W` (`src/features/retro-office/core/district.ts:18`,
height 720 at `:19`; `CANVAS_W` 3600 at `constants.ts:31`).

| Department | Own room (id, rect) | Lead desk | Member desks inside (1..4) | Pixel room status |
|---|---|---|---|---|
| COO (Orchestrator) | `coo-office` — uniform 360x280 at x2240, y400 (south row, middle, in the east quarter); south door | `coo-office-desk` at (2264,420), 130x55 | None — capacity-1 office (template adds 2 visitor chairs) | East uniform 12x11: block bx57,by2, zone `coo-office` (58,3,10,9) at `src/features/pixel-office/map/hermesHqMap.ts:500`, lead `desk-east-coo-lead`; capacity-1 parity (S7-05): lead-only — only `desk-east-coo-lead`, no `desk-east-coo1`..`4` member desks, plus 2 visitor chairs at (66,6) and (66,9) |
| strategy | `room-strategy` — uniform 360x280 at x1820, y40 (north row, west) | `dept-strategy-lead-desk` (1844,60) | `dept-strategy-desk-1`..`4` (1844,150), (1986,150), (1844,230), (1986,230) | East uniform 12x11: block bx71,by2, zone `room-strategy-east` (72,3,10,9) at `hermesHqMap.ts:501`; **west exception:** legacy west pod `room-strategy` (18,10,10,9) at `:492` with `desk-a1`..`a4` at `:388`-`:391` retained |
| experience | `room-experience` — uniform 360x280 at x2240, y40 (north row, middle) | `dept-experience-lead-desk` (2264,60) | `dept-experience-desk-1`..`4` (2264,150), (2406,150), (2264,230), (2406,230) | East uniform 12x11: block bx57,by15, zone `room-experience-east` (58,16,10,9) at `:502`; **west exception:** legacy west pod `room-experience` (29,10,10,9) at `:493` with `desk-b1`..`b4` at `:392`-`:395` retained |
| agents | `room-agents` — uniform 360x280 at x2660, y40 (north row, east) | `dept-agents-lead-desk` (2684,60) | `dept-agents-desk-1`..`4` (2684,150), (2826,150), (2684,230), (2826,230) | East uniform 12x11 only: block bx71,by15, zone `room-agents` (72,16,10,9) at `:503` — no west pod |
| architecture | `room-architecture` — uniform 360x280 at x1820, y400 (south row, west) | `dept-architecture-lead-desk` (1844,420) | `dept-architecture-desk-1`..`4` (1844,510), (1986,510), (1844,590), (1986,590) | East uniform 12x11 only: block bx57,by28, zone `room-architecture` (58,29,10,9) at `:504` — no west pod |
| verification | `room-verification` — uniform 360x280 at x2660, y400 (south row, east) | `dept-verification-lead-desk` (2684,420) | `dept-verification-desk-1`..`4` (2684,510), (2826,510), (2684,590), (2826,590) | East uniform 12x11 only (department room): block bx71,by28, zone `room-verification` (72,29,10,9) at `:505`; west `qa-lab` (45,25,9,15) at `:499` remains a lab facility, with `desk-verification-lead` (47,31) at `:424` reusing the `qa_terminal` object at `:358` |

Pixel status is map-level only. The east quarter is six uniform
12x11 blocks including walls (x57-68 / x71-82, rows y2-12 / y15-25 /
y28-38; interiors 10x9) at `hermesHqMap.ts:117`-`:118`, with block
origins in `eastRooms` at `:202`-`:209` (coo 57,2; strategy 71,2;
experience 57,15; agents 71,15; architecture 57,28; verification
71,28) and one template per room — lead desk at the interior NW
corner plus a 2x2 member grid (objects loop at `:365`, desks loop at
`:405`), except the COO office which is lead-only capacity-1 parity:
the `coo` branch keeps only `desk-east-coo-lead` (member desks skipped
at `:409`) and adds 2 visitor chairs east (objects at `:369`-`:374`;
asserted at `tests/unit/pixelOfficeMap.test.ts:173`-`:183`). Doors are 2 tiles facing the nearest horizontal
corridor: the north row opens south (y12), the middle and south rows
open north (y15 / y28) (`:171`-`:182`; door tiles verified in
`tests/unit/pixelOfficeMap.test.ts:202`-`:208`). West exception:
strategy and experience keep their pre-existing west pods with 10x9
interior zones (`tests/unit/pixelOfficeMap.test.ts:122`-`:126`
records the retained pods and qa-lab as a lab facility, not the
verification department room) in addition to their east uniform
rooms; agents, architecture, verification, and the COO have no west
department pod. The east template desks are map-level slots only
(`hermesHqMap.ts:394`-`:396`): department/lead/COO seating fill
remains 3D-only — pixel agents are not seated by department.

Demo agent roster — naming contract `FirstName (Title)`, 8 agents in
the `agents` map (`server/demo-gateway-adapter.js:11`-`:96`):

- `demo-orchestrator` — **Avery (COO)** — title `COO (Orchestrator)` (`:13`-`:18`; parenthetical shortens the full title)
- `demo-researcher` — **Ivy (Researcher)** — title `Researcher` (`:23`-`:28`)
- `demo-builder` — **Rune (Builder)** — title `Builder`, role `Builder` (`:35`-`:38`)
- `demo-lead-strategy` — **Sana (Strategy Lead)** — title `Strategy Lead` (`:42`-`:47`)
- `demo-lead-architecture` — **Mika (Lead Architect)** — title `Lead Architect` (`:53`-`:58`)
- `demo-lead-agents` — **Theo (Agents Lead)** — title `Agents Lead` (`:64`-`:69`)
- `demo-lead-experience` — **Lena (Experience Lead)** — title `Experience Lead` (`:75`-`:80`)
- `demo-lead-verification` — **Omar (Verification Lead)** — title `Verification Lead` (`:86`-`:91`)

Locked by `tests/unit/demoGatewayAdapter.test.ts:107`-`:152` (leads,
researcher, and orchestrator name/title/role; builder name/role/title at
`:144`-`:147`).

Seating: in `OfficeScreen` the resolved department lead prefers the
department lead desk (`src/features/office/screens/OfficeScreen.tsx:1725`),
and the COO candidate — executive/owner profile first, else
`demo-orchestrator`, else `main` (`:1700`) — prefers
`coo-office-desk` when free (`:1714`). Settings and builder desk
assignments still win and are never mutated by this fill. Demo leads
are seated the same way (S6-07): the loop builds
`hierarchyWithDemoLeads` via `withDemoDepartmentLeadProfiles`
(`OfficeScreen.tsx:1708`, a deprecated alias delegating to
`withDemoAgentProfiles` at `src/lib/office/departments.ts:295`; synthesis
covers the full 8-agent demo roster and skips existing profiles at `:259`)
and calls
`departmentForAgent(hierarchyWithDemoLeads, agent.agentId)`
(`OfficeScreen.tsx:1736`), so `demo-lead-*` agents resolve their
department and lead desk without an explicit profile. Starter schema
zones mirror the uniform rects (`src/lib/office/schema.ts:434`-`:439`,
department zones at `:452`-`:481`); `zone_coo_office` (capacity 1,
`:483`) is a label only — the real COO room is the `coo-office` room
above.

## 8. Runtime modes (note, 2026-12-12)

Hermes3D ships three bundled gateway adapters. All three listen on
`ws://localhost:18789` by default — run one at a time (a second adapter
on the same port cannot bind). Connect Studio to the one running
adapter; Studio accepts `adapterType` values `hermes`, `hermes-agent`,
`demo`, `custom`, or `opencode`.

| Run command | Adapter file | hello-ok `adapterType` | Backend |
|---|---|---|---|
| `npm run demo-gateway` | `server/demo-gateway-adapter.js` | `demo` (`:545`) | Mock demo roster (incl. `demo-lead-*`, section 7) — no real agent runtime |
| `npm run hermes-adapter` | `server/hermes-gateway-adapter.js` | `hermes` (`:1256`) | Real Hermes gateway |
| `npm run opencode-adapter` | `server/opencode-adapter.js` | `opencode` + `adapterName: "opencode"` (`:1418`-`:1419`, protocol 3) | OpenCode v2 server HTTP API via `opencode serve` |

OpenCode mode (`server/opencode-adapter.js`, verified 2026-12-12;
`npm run opencode-adapter` in `package.json`): the adapter probes
`GET /api/info` (health — `GET /api/health` is 404) on the OpenCode
server (`OPENCODE_SERVER_URL`, default `http://127.0.0.1:4096`) and,
when unreachable and autostart is on (`OPENCODE_SERVER_AUTOSTART`,
default true), spawns `opencode serve` itself (`spawn` at
`server/opencode-adapter.js:384`, readiness deadline 45000 ms at `:413`,
probe/ensure at `:436`). Probed routes are documented in the file
header (`:9`-`:33`): agent list, session create/get/list, async prompt,
the experimental wait, message history (newest-first), interrupt (no
`/abort` route), model switch, session delete, model/skill lists, and
the SSE event stream. When the OpenCode server has a password set (env
names in the header at `:42`-`:48`:
`OPENCODE_SERVER_PASSWORD`/`OPENCODE_PASSWORD`), every `/api/*` call
uses HTTP Basic with username `opencode`; the adapter sends it only
when set and never logs it. `models.list` never forwards model
`settings` (may contain apiKey values; header `:28`-`:29`).

Agent display mapping (`DISPLAY_MAP` at `server/opencode-adapter.js:155`-`:171`;
office ids sanitize `/` to `-`, e.g. `strategy-product-manager`, registry
maps at `:464`-`:466`; `build` is the default agent at `:997`):

| OpenCode agent id | Office name | Title/role |
|---|---|---|
| `build` | Avery (COO) | COO (Orchestrator) |
| `strategy/product-manager` | Sana (Strategy Lead) | Strategy Lead |
| `architecture/architect` | Mika (Lead Architect) | Lead Architect |
| `agents/agent-architect` | Theo (Agents Lead) | Agents Lead |
| `experience/experience-lead` | Lena (Experience Lead) | Experience Lead |
| `verification/qa-lead` | Omar (Verification Lead) | Verification Lead |
| `strategy/roadmap-analyst` | Ivy (Roadmap Analyst) | Roadmap Analyst |
| `architecture/platform-engineer` | Kai (Platform Engineer) | Platform Engineer |
| `agents/gateway-engineer` | Devi (Gateway Engineer) | Gateway Engineer |
| `experience/threejs-engineer` | Rin (Three.js Engineer) | Three.js Engineer |
| `experience/pixel-office-engineer` | Pax (Pixel Engineer) | Pixel Engineer |
| `verification/code-reviewer` | Rhea (Code Reviewer) | Code Reviewer |
| `verification/test-engineer` | Tomas (Test Engineer) | Test Engineer |
| `general` | General (Subagent) | Subagent |
| `explore` | Explore (Scout) | Scout |

`plan` is skipped (primary read-only planner with no firm charter;
`build` is the COO entry) and hidden `compaction`/`title`/`summary`
agents are filtered (`SKIP_AGENT_IDS` at `:173`, filter at `:463`).
Workspace shown in the office is the OpenCode server's
`location.directory` (`:475`).

v1 limitations (honest subset — no fake success):

- Only 13 methods are advertised (`IMPLEMENTED_METHODS` at `:136`-`:150`):
  `agents.list`, `sessions.list`, `sessions.preview`, `sessions.patch`,
  `sessions.reset`, `chat.send`, `chat.abort`, `chat.history`,
  `agent.wait`, `status`, `config.get`, `skills.status`, `models.list`.
  Everything else (`agents.create`/`update`/`delete`/`get`, `files.*`,
  `config.set`/`patch`, `exec.*`, `cron.*`, `wake`) returns
  `unsupported_method` (`:986`).
- Chat is sync-then-emit, not token-streamed: prompt -> experimental
  wait (`:812`) -> fetch messages -> one delta carrying the full reply
  text (`:852`-`:855`) + final + presence. The SSE `/api/event` stream
  is not translated in v1. A failed run emits a chat error event with
  the server message — never a fake reply.
- Session registry persists to `~/.hermes/opencode-adapter-sessions.json`
  (override `OPENCODE_ADAPTER_SESSIONS_FILE`; load at `:245`), tolerant
  of a corrupt file.
- `.env` is loaded only via `applyRuntimeEnv` on the startup path
  (`:1028`-`:1029`), never as an import side effect.

Config env (names and code defaults only, header `:42`-`:48`):
`OPENCODE_ADAPTER_PORT` (18789), `OPENCODE_SERVER_URL`
(`http://127.0.0.1:4096`), `OPENCODE_SERVER_AUTOSTART` (true),
`OPENCODE_BIN`, `OPENCODE_SERVER_PASSWORD`/`OPENCODE_PASSWORD`,
`OPENCODE_ADAPTER_SESSIONS_FILE`.

Line cites in this section are into `server/opencode-adapter.js`
unless another file is named. Spec-status row:
`docs/spec-status.md` (opencode runtime mode).

CR fix pass (2026-12-12, supersedes the v1 autostart, registry, chat,
hello-event, and `sessions.patch` claims above where they conflict;
historical line cites above retained, superseded where moved, fresh
cites for touched claims only): WS `verifyClient` allows absent Origin
or `http://localhost:*`/`http://127.0.0.1:*` only (`isAllowedWsOrigin`
at `server/opencode-adapter.js:281`, `verifyClient` at `:1470`;
hello-ok retains `operator.admin` at `:1434` on localhost trust —
do not expose the adapter beyond trusted loopback clients). Autostart
is loopback-only (`isLoopbackHostname` 127.0.0.1/localhost/::1
bracket-stripped at `:276`, refusal in `spawnAndWait` at `:610`-`:613`;
the 45000 ms readiness deadline is now at `:664`) and Windows `.ps1`
shims spawn via `powershell -NoProfile -ExecutionPolicy Bypass -File`
with `shell:false` (`.ps1` branch at `:545`-`:549`; `.cmd`/`.bat` via
ComSpec at `:538`-`:543`). Registry writes are atomic (temp file in
the same directory + `renameSync`; `saveRegistryToDisk` at `:395`,
rename at `:404`) and corrupt loads quarantine to
`<file>.corrupt-<timestamp>` (`:382`-`:383`) instead of overwriting
the sole copy. `ocFetch` defaults to a 30000 ms timeout (`:472`;
`/wait` passes 180000 at `:1202`) with a 5 MiB capped body read
(`MAX_RESPONSE_BYTES` at `:259`, `readResponseBodyCapped` at `:420`).
`chat.send` snapshots the latest pre-prompt assistant id and errors
when no new assistant reply arrives, rather than replaying a stale
reply (`snapshotAssistantId` at `:1155`/`:1158`, stale guard at
`:1222`-`:1223`). `sessions.patch` returns `resErr` `not_found` on an
unresolvable model with no fabricated resolved model (`:986`/`:990`).
Hello events are now `chat`/`presence` only (`:1421`).

Adapter persistence suites (2026-12-12, supersedes the v1 limitations list
above where they conflict — "only 13 methods" and
`agents.create`/`files.*`/`config.set`/`patch` returning
`unsupported_method` in OpenCode mode):

- **OpenCode adapter** (`server/opencode-adapter.js`): 21 implemented
  methods now (`IMPLEMENTED_METHODS` at `:258`), adding
  `agents.create`/`update`/`delete`, `agents.files.get`/`set`,
  `config.set`/`patch`, and `exec.approvals.get`. Custom agents persist
  in an adapter registry (`~/.hermes/opencode-adapter-agents.json`, env
  override `OPENCODE_ADAPTER_AGENTS_FILE`); built-in update/delete return
  `unsupported_method`, unknown ids `not_found`. `agents.files.*` work on
  real files sandboxed to each agent workspace under a 256 KiB cap
  (`MAX_AGENT_FILE_BYTES` at `:252`). `config.*` is backed by an
  adapter-owned store (`~/.hermes/opencode-adapter-config.json`) — never
  the real OpenCode config. Deviations from upstream PR45: no FS tool-loop
  tools and no profile/`COMPANY.md`/skill system-prompt assembly (OpenCode
  agents carry their own prompts from `.opencode/agents` files and use
  native file tools); custom agents chat via `build` with instructions
  prepended to the first message only. Writes are atomic with corrupt-file
  quarantine (`:528`, `:542`).
- **Hermes adapter** (`server/hermes-gateway-adapter.js`, PR45 equivalents
  adapted): workspace-sandboxed `FS_TOOLS` (`:215`) plus
  `buildAgentSystemPrompt` (`:339`) assembling profile files +
  `COMPANY.md` + workspace skills within a 60000-char budget (`:305`);
  agents, agent files, and gateway config persist atomically to
  `~/.hermes/hermes3d-*.json` (`:496`-`:498`) — the gateway-config store
  is deliberately not the real `~/.hermes/config.json`. Deviation: no
  chat-language rule is appended (`:300`-`:302`); language choice stays
  with the caller. The office model selector also now persists through
  `sessions.patch` (see `docs/spec-status.md`, model stickiness note), so a
  per-session model choice survives re-hydration in both runtimes.

## 9. OpenCode backend mode (first-class, 2026-12-12)

Hermes3D Studio now treats `opencode` as a first-class backend alongside Hermes/Demo: the OpenCode adapter reports adapterType `opencode`, chat travels the gateway WebSocket (only `custom` uses the HTTP runtime path), and the connect screens offer an OpenCode backend button (`ws://localhost:18789`). Firm agents (sanitized dept-role ids) get synthesized hierarchy profiles, so department leads resolve in the Departments panel and seating in OpenCode mode, and the COO candidate includes the `build` agent.


## 10. Firm model policy (2026-12-12)

The COO sets one firm model in Studio gateway settings (`gateway.firmModel`, composite provider/model id). The OpenCode adapter applies it to every new office session unless that session explicitly selected a configured model; department leads may override per spawn order (packet `model`, restricted to configured providers). Agent editor hierarchy profiles may carry a per-agent model override, preserved on save; otherwise agents inherit the firm model.
