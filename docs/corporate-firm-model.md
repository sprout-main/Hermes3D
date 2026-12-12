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
  (`AgentsPageScreen.tsx` create-agent spawn; `canLeadSpawn` in
  `departmentSpawn.ts`). Managers/leads deliberately get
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
   a packet containing: role, task, owned paths, a guidelines reference
   (section 5), and acceptance tests. Minimum code satisfying the spec, exact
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

## 7. HQ layout — department rooms and the COO office (Sprint 6, landed)

Each department and the COO (Orchestrator) have their own room in the 3D
office. The contract is `roomId` + `leadDeskId` per department and the
`COO_OFFICE` export in `src/lib/office/departments.ts:42` (strategy),
`:51` (architecture), `:60` (agents), `:69` (experience), `:78`
(verification — `qa-lab`), and `:85` (COO office). The 3D room
rectangles are `DEPARTMENT_ROOM_RECTS`
(`src/features/retro-office/core/furnitureDefaults.ts:1068`) and
`COO_OFFICE_ROOM_RECT` (`:1082`); the rooms are added flag-gated by
`hermes-office-department-rooms-migration-v1`
(`src/features/retro-office/core/constants.ts:13`) through
`ensureOfficeDepartmentRooms` / `ensureOfficeVerificationLeadDesk` /
`ensureOfficeCooOffice` (`furnitureDefaults.ts:1291`, `:1353`,
`:1380`), chained in `RetroOffice3D` after
`ensureOfficeDepartmentAreas`
(`src/features/retro-office/RetroOffice3D.tsx:2538`). Verification's
room is the existing QA lab: no new outer walls, only the lead desk
(shelf/plant/lamp/chair) inside it. QA corridor reachability (S6-09,
`tests/unit/departmentRoomsReachability.test.ts:279`): the lead seat
(first-free cell (57,23)) is ROAM-reached via the QA east-wall gap,
the west-tunnel cell (54,11) is free but not ROAM-seen (sealed pocket;
(54,10) blocked), and desk-1..4 seats stay in sealed interior pockets
— interior-only except the lead.

| Department | Own room (id, anchor area) | Lead desk | Member desks inside | Pixel room status |
|---|---|---|---|---|
| COO (Orchestrator) | `coo-office` — rect x875, y205, w170, h115; door west at y215 | `coo-office-desk` (`executive_desk` at 883,213, facing 90) | None — capacity-1 office, no member desks | Landed (map): zone `coo-office` (57,12,9,19) and `desk-coo-lead` (60,14) in `src/features/pixel-office/map/hermesHqMap.ts:456` / `:376`; east-wing middle room walled at `:143`, `:165`–`:166` |
| strategy | `room-strategy` — rect x185, y100, w295, h240, around the `meeting_room` anchor; door east at y220 | `dept-strategy-lead-desk` (330,118) | `dept-strategy-desk-1`.. `4` (225/340, 185/245) | Landed (map): zone `room-strategy` (18,10,10,9) at `hermesHqMap.ts:447`, walled west pod at `:168`–`:171`, desks `desk-a1`.. `a4` at `:354` |
| architecture | `room-architecture` — rect x1910, y495, w290, h225, `server_room` anchor (east wing south); door north at x1950 | `dept-architecture-lead-desk` (2088,503) | `dept-architecture-desk-1`.. `4` (1950/2070, 590/660) | Landed (map): zone `room-architecture` (57,32,9,8) at `hermesHqMap.ts:457`, desks `desk-east-architecture1`.. `4` at `:370` |
| agents | `room-agents` — rect x1910, y125, w290, h250, `server_room` gateway-bay anchor (east wing north); door south at x1950 | `dept-agents-lead-desk` (2088,308) | `dept-agents-desk-1`.. `4` (1950/2060, 165/240) | Landed (map): zone `room-agents` (57,2,9,9) at `hermesHqMap.ts:455`, desks `desk-east-agents1`.. `4` at `:366` |
| experience | `room-experience` — rect x70, y360, w660, h125, `jukebox` anchor; door east at y395 | `dept-experience-lead-desk` (590,410) | `dept-experience-desk-1`.. `4` (110/230/350/470, 400) | Landed (map): zone `room-experience` (29,10,10,9) at `hermesHqMap.ts:448`, desks `desk-b1`.. `b4` at `:358` |
| verification | `qa-lab` — the existing QA lab room (derived rect x1358, y40, w184, h640), `qa_lab` anchor; **no new walls** | `dept-verification-lead-desk` (1366,613), inside the QA lab | `dept-verification-desk-1`.. `4` (1420, 150/250/370/500), inside the QA lab | Landed (map): zone `qa-lab` (45,25,9,15) at `hermesHqMap.ts:454`, `desk-verification-lead` (47,31) reusing the `qa_terminal` object at `:378` |

Seating: in `OfficeScreen` the resolved department lead prefers the
department lead desk (`src/features/office/screens/OfficeScreen.tsx:1725`),
and the COO candidate — executive/owner profile first, else
`demo-orchestrator`, else `main` (`:1700`) — prefers
`coo-office-desk` when free (`:1714`). Settings and builder desk
assignments still win and are never mutated by this fill. Demo leads
are seated the same way (S6-07): the loop builds
`hierarchyWithDemoLeads` via `withDemoDepartmentLeadProfiles`
(`OfficeScreen.tsx:1708`; synthesis skips existing profiles at
`src/lib/office/departments.ts:208`) and calls
`departmentForAgent(hierarchyWithDemoLeads, agent.agentId)`
(`OfficeScreen.tsx:1736`), so `demo-lead-*` agents resolve their
department and lead desk without an explicit profile. The starter
schema zone `zone_coo_office` (capacity 1,
`src/lib/office/schema.ts:482`) is a label only; the real COO room is
the `coo-office` room above.

Pixel status is map-level only, with full perimeter enclosure: each
department room perimeter is walled except exactly its intended door
tiles — strategy `21,19`, experience `34,19`, agents `56,9`, COO
`56,17`/`56,18`, architecture `56,36`/`56,37`, qa-lab `44,30`/`44,31`
(S6-12 test at `tests/unit/pixelOfficeMap.test.ts:173`) — and the x56
door tiles are floored (`floor_white` at `hermesHqMap.ts:119`, COO
`floor_wood` at `:120`; test at `pixelOfficeMap.test.ts:208`). The
pixel lead slots (`desk-coo-lead` at `:376`,
`desk-verification-lead` at `:378`) remain map-level only, under the
comment at `:374` (S6-14): department/lead/COO seating fill is
3D-only — `PixelOffice2D` receives no `deskAssignmentByDeskUid`
(no match in `src/features/pixel-office/PixelOffice2D.tsx`), so pixel
agents are not seated by department.
