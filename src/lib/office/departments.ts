import {
  departmentOfAgentId,
  normalizeOfficeHierarchyState,
  profileForRole,
  resolveDepartmentLeadId,
  type OfficeHierarchyRole,
  type OfficeHierarchyState,
} from "./hierarchy";

/**
 * Department contract (TEAM_PLAN.md): the five departments mirror
 * DEFAULT_OFFICE_TEAMS (team id === department id). Pure helpers only:
 * no React, no IO.
 */
export type DepartmentId =
  | "strategy"
  | "architecture"
  | "agents"
  | "experience"
  | "verification";

export interface OfficeDepartment {
  id: DepartmentId;
  name: string;
  charter: string;
  color: string;
  /** Office interaction place this department clusters around. */
  placeId: string;
  /** 3D office room enclosing this department's whole desk cluster. */
  roomId: string;
  /** Stable lead-desk furniture id inside the department room. */
  leadDeskId: string;
}

export const OFFICE_DEPARTMENTS: readonly OfficeDepartment[] = [
  {
    id: "strategy",
    name: "Strategy",
    charter: "Priorities, roadmap, and standups",
    color: "#f59e0b",
    placeId: "meeting_room",
    roomId: "room-strategy",
    leadDeskId: "dept-strategy-lead-desk",
  },
  {
    id: "architecture",
    name: "Architecture",
    charter: "Runtime, settings, and trust boundary",
    color: "#2563eb",
    placeId: "server_room",
    roomId: "room-architecture",
    leadDeskId: "dept-architecture-lead-desk",
  },
  {
    id: "agents",
    name: "Agents",
    charter: "Gateway adapters, skills, and delegation",
    color: "#9333ea",
    placeId: "server_room",
    roomId: "room-agents",
    leadDeskId: "dept-agents-lead-desk",
  },
  {
    id: "experience",
    name: "Experience",
    charter: "3D/2D office experience",
    color: "#ec4899",
    placeId: "jukebox",
    roomId: "room-experience",
    leadDeskId: "dept-experience-lead-desk",
  },
  {
    id: "verification",
    name: "Verification",
    charter: "QA gate and compliance",
    color: "#22c55e",
    placeId: "qa_lab",
    roomId: "qa-lab",
    leadDeskId: "dept-verification-lead-desk",
  },
];

/** COO (Orchestrator) office: separate room + executive desk (experience). */
export const COO_OFFICE = {
  id: "coo-office",
  roomId: "coo-office",
  deskId: "coo-office-desk",
  name: "COO (Orchestrator) Office",
};

export const OFFICE_DEPARTMENT_BY_ID: Record<DepartmentId, OfficeDepartment> =
  Object.fromEntries(OFFICE_DEPARTMENTS.map((dept) => [dept.id, dept])) as Record<
    DepartmentId,
    OfficeDepartment
  >;

export const isDepartmentId = (value: unknown): value is DepartmentId =>
  typeof value === "string" && value in OFFICE_DEPARTMENT_BY_ID;

const coerceAgentId = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

/**
 * Department for an agent (CR4-10): delegates to the hierarchy single
 * resolver `departmentOfAgentId` (validated against existing teams),
 * then narrows the result to a known DepartmentId.
 */
export function departmentForAgent(
  state: OfficeHierarchyState,
  agentId: string,
): DepartmentId | null {
  const departmentId = departmentOfAgentId(state, agentId);
  return isDepartmentId(departmentId) ? departmentId : null;
}

export type DepartmentRoleClass = "lead" | "member" | "contractor" | "intern";

/** manager/lead/owner/executive share the lead rule class. */
export function departmentRoleClassForRole(
  role: OfficeHierarchyRole,
): DepartmentRoleClass {
  switch (role) {
    case "owner":
    case "executive":
    case "manager":
    case "lead":
      return "lead";
    case "contractor":
      return "contractor";
    case "intern":
      return "intern";
    default:
      return "member";
  }
}

const ROLE_CLASS_RULES: Record<DepartmentRoleClass, readonly string[]> = {
  lead: [
    "Own outcomes for the department.",
    "Review member work before it is accepted.",
    "May issue spawn orders within the department.",
    "Escalate conflicts to the COO (Orchestrator).",
  ],
  member: [
    "Work only on the assigned scope and owned paths.",
    "Report exact metrics (counts and test results).",
    "Request review from your lead before claiming done.",
  ],
  contractor: ["Read-only findings: report findings, do not mutate."],
  intern: ["Supervised work only; no delegation."],
};

/**
 * Numbered guideline rules ("1.1", "1.2", ...) for a role class, prefixed
 * with the department charter rule when a department is given. Deterministic.
 */
export function guidelinesForRole(
  departmentId: DepartmentId | null,
  roleClass: DepartmentRoleClass,
): string[] {
  const rules: string[] = [];
  const department = departmentId ? OFFICE_DEPARTMENT_BY_ID[departmentId] : undefined;
  if (department) {
    rules.push("Department charter (" + department.name + "): " + department.charter);
  }
  rules.push(...ROLE_CLASS_RULES[roleClass]);
  return rules.map((rule, index) => "1." + String(index + 1) + " " + rule);
}

const DEMO_LEAD_PREFIX = "demo-lead-";
const DEMO_ORCHESTRATOR_ID = "demo-orchestrator";

/**
 * Demo department-lead synthesis (for demo-gateway consumers, CR4-05/06):
 * clones `state`, and for each agentId in `agentIds` matching
 * `demo-lead-<validDepartment>` that has NO explicit profile, synthesizes
 * a manager profile reporting to "demo-orchestrator" in that department.
 * Then, for each department team (team id === department id) with an empty
 * leadAgentId, sets leadAgentId to `demo-lead-<dept>` when that agent was
 * present in `agentIds` and its synthesized/existing profile resolves to
 * that department. Returns a normalized state. No synthesis for non-demo
 * ids, and the input state is never mutated.
 */
export function withDemoDepartmentLeadProfiles(
  state: OfficeHierarchyState,
  agentIds: readonly string[],
): OfficeHierarchyState {
  const presentIds = new Set<string>();
  for (const candidate of agentIds ?? []) {
    const id = coerceAgentId(candidate);
    if (id) presentIds.add(id);
  }
  const byAgentId: OfficeHierarchyState["byAgentId"] = {
    ...(state?.byAgentId ?? {}),
  };
  const teams = (Array.isArray(state?.teams) ? state.teams : []).map((team) => ({
    ...team,
    memberAgentIds: [...(team.memberAgentIds ?? [])],
  }));

  for (const id of presentIds) {
    if (!id.startsWith(DEMO_LEAD_PREFIX)) continue;
    const departmentId = id.slice(DEMO_LEAD_PREFIX.length);
    if (!isDepartmentId(departmentId)) continue;
    if (byAgentId[id]) continue;
    byAgentId[id] = profileForRole(id, "manager", {
      departmentId,
      teamId: departmentId,
      reportsToAgentId: DEMO_ORCHESTRATOR_ID,
    });
  }

  const synthesizedState: OfficeHierarchyState = {
    byAgentId,
    teams,
    ...(state?.updatedAt ? { updatedAt: state.updatedAt } : {}),
  };
  const normalizedTeamsSource = normalizeOfficeHierarchyState(synthesizedState);
  const nextTeams = normalizedTeamsSource.teams.map((team) => {
    if (!isDepartmentId(team.id) || coerceAgentId(team.leadAgentId)) return team;
    const candidateId = DEMO_LEAD_PREFIX + team.id;
    if (!presentIds.has(candidateId)) return team;
    if (departmentForAgent(normalizedTeamsSource, candidateId) !== team.id) {
      return team;
    }
    return { ...team, leadAgentId: candidateId };
  });

  return normalizeOfficeHierarchyState({
    ...synthesizedState,
    byAgentId: normalizedTeamsSource.byAgentId,
    teams: nextTeams,
  });
}

export interface DepartmentRosterMember {
  agentId: string;
  role: OfficeHierarchyRole;
  reportsToAgentId: string | null;
  guidelines: string[];
}

export interface DepartmentRoster {
  department: OfficeDepartment;
  leadAgentId: string | null;
  members: DepartmentRosterMember[];
}

/**
 * Live roster for a department (CR4-10/CR4-14): demo department-lead
 * profiles are synthesized internally first (see
 * withDemoDepartmentLeadProfiles) so demo leads resolve without caller
 * changes, and the lead is resolved via the hierarchy single resolver
 * `resolveDepartmentLeadId`. Members are the given agentIds (deduped,
 * input order) in the department EXCLUDING the leadAgentId, which is
 * kept only in the separate leadAgentId field.
 */
export function departmentRoster(
  state: OfficeHierarchyState,
  agentIds: readonly string[],
  departmentId: DepartmentId,
): DepartmentRoster {
  const department = OFFICE_DEPARTMENT_BY_ID[departmentId];
  const effectiveState = withDemoDepartmentLeadProfiles(state, agentIds ?? []);
  const leadAgentId = resolveDepartmentLeadId(effectiveState, departmentId);
  const seen = new Set<string>();
  const members: DepartmentRosterMember[] = [];
  for (const candidate of agentIds ?? []) {
    const id = coerceAgentId(candidate);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (id === leadAgentId) continue;
    if (departmentForAgent(effectiveState, id) !== departmentId) continue;
    const profile = effectiveState.byAgentId[id];
    members.push({
      agentId: id,
      role: profile?.role ?? "member",
      reportsToAgentId: profile?.reportsToAgentId ?? null,
      guidelines: resolveMemberGuidelines(effectiveState, id).rules,
    });
  }
  return {
    department,
    leadAgentId,
    members,
  };
}

export interface MemberGuidelines {
  departmentId: DepartmentId | null;
  leadAgentId: string | null;
  roleClass: DepartmentRoleClass;
  canDelegate: boolean;
  canReview: boolean;
  canApprove: boolean;
  canCallMeetings: boolean;
  rules: string[];
}

/**
 * Guidelines for one agent. Agents without a hierarchy profile default to
 * the member rule class with all authority flags false and no department.
 * The lead is resolved via the hierarchy single resolver
 * `resolveDepartmentLeadId` over all profiles in the state.
 */
export function resolveMemberGuidelines(
  state: OfficeHierarchyState,
  agentId: string,
): MemberGuidelines {
  const id = coerceAgentId(agentId);
  const profile = id && state?.byAgentId ? state.byAgentId[id] : undefined;
  const departmentId = id ? departmentForAgent(state, id) : null;
  const roleClass: DepartmentRoleClass = profile
    ? departmentRoleClassForRole(profile.role)
    : "member";
  return {
    departmentId,
    leadAgentId:
      departmentId && state?.byAgentId
        ? resolveDepartmentLeadId(state, departmentId)
        : null,
    roleClass,
    canDelegate: profile?.canDelegate ?? false,
    canReview: profile?.canReview ?? false,
    canApprove: profile?.canApprove ?? false,
    canCallMeetings: profile?.canCallMeetings ?? false,
    rules: guidelinesForRole(departmentId, roleClass),
  };
}