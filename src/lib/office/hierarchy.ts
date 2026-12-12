export type OfficeHierarchyRole =
  | "owner"
  | "executive"
  | "manager"
  | "lead"
  | "member"
  | "contractor"
  | "intern";

export interface OfficeTeam {
  id: string;
  name: string;
  description?: string;
  leadAgentId?: string | null;
  managerAgentId?: string | null;
  memberAgentIds: string[];
  departmentId?: string | null;
}

export interface AgentHierarchyProfile {
  agentId: string;
  role: OfficeHierarchyRole;
  reportsToAgentId?: string | null;
  teamId?: string | null;
  departmentId?: string | null;
  model?: string;
  canDelegate: boolean;
  canReview: boolean;
  canApprove: boolean;
  canCallMeetings: boolean;
}

export interface OfficeHierarchyState {
  byAgentId: Record<string, AgentHierarchyProfile>;
  teams: OfficeTeam[];
  updatedAt?: string;
}

export interface HierarchyRoleFlags {
  canDelegate: boolean;
  canReview: boolean;
  canApprove: boolean;
  canCallMeetings: boolean;
}

const OFFICE_HIERARCHY_ROLES: readonly OfficeHierarchyRole[] = [
  "owner",
  "executive",
  "manager",
  "lead",
  "member",
  "contractor",
  "intern",
];

const ALL_FALSE_FLAGS: HierarchyRoleFlags = {
  canDelegate: false,
  canReview: false,
  canApprove: false,
  canCallMeetings: false,
};

const makeDefaultTeam = (id: string): OfficeTeam => ({
  id,
  name: id,
  leadAgentId: null,
  managerAgentId: null,
  memberAgentIds: [],
  departmentId: id,
});

/** Teams mirroring the TEAM_PLAN departments (hierarchy-and-teams-spec.md). */
export const DEFAULT_OFFICE_TEAMS: OfficeTeam[] = [
  makeDefaultTeam("strategy"),
  makeDefaultTeam("architecture"),
  makeDefaultTeam("agents"),
  makeDefaultTeam("experience"),
  makeDefaultTeam("verification"),
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

const isOfficeHierarchyRole = (value: unknown): value is OfficeHierarchyRole =>
  typeof value === "string" &&
  (OFFICE_HIERARCHY_ROLES as readonly string[]).includes(value);

const normalizeRole = (value: unknown): OfficeHierarchyRole =>
  isOfficeHierarchyRole(value) ? value : "member";

const coerceNullableString = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

// CR2-11 caps: over-cap primary ids/names drop the entry; over-cap optional
// references (reportsTo/teamId/departmentId) are nulled (invalid-safe).
// See officeHierarchy tests.
const MAX_PROFILES = 500;
const MAX_TEAMS = 100;
const MAX_MEMBERS_PER_TEAM = 500;
const MAX_STRING_LENGTH = 128;

const isOverCap = (value: string | null): boolean =>
  value !== null && value.length > MAX_STRING_LENGTH;

const cloneDefaultTeams = (): OfficeTeam[] =>
  DEFAULT_OFFICE_TEAMS.map((team) => ({
    ...team,
    memberAgentIds: [...team.memberAgentIds],
  }));

/** Authority flags are derived from role; unknown roles fall back to member. */
export function hierarchyFlagsForRole(role: OfficeHierarchyRole): HierarchyRoleFlags {
  switch (role) {
    case "owner":
    case "executive":
      return {
        canDelegate: true,
        canReview: true,
        canApprove: true,
        canCallMeetings: true,
      };
    case "manager":
    case "lead":
      return {
        canDelegate: true,
        canReview: true,
        canApprove: false,
        canCallMeetings: true,
      };
    default:
      return { ...ALL_FALSE_FLAGS };
  }
}

export function profileForRole(
  agentId: string,
  role: OfficeHierarchyRole,
  overrides?: Partial<Omit<AgentHierarchyProfile, "agentId" | "role">>,
): AgentHierarchyProfile {
  const normalizedRole = normalizeRole(role);
  return {
    agentId: typeof agentId === "string" ? agentId.trim() : "",
    role: normalizedRole,
    reportsToAgentId: coerceNullableString(overrides?.reportsToAgentId),
    teamId: coerceNullableString(overrides?.teamId),
    departmentId: coerceNullableString(overrides?.departmentId),
    ...(coerceNullableString(overrides?.model) && !isOverCap(coerceNullableString(overrides?.model)) ? { model: coerceNullableString(overrides?.model) as string } : {}),
    // Flags are always derived from role, never taken from overrides.
    ...hierarchyFlagsForRole(normalizedRole),
  };
}

const normalizeTeam = (value: unknown): OfficeTeam | null => {
  if (!isRecord(value)) return null;
  const id = coerceNullableString(value.id);
  if (!id || isOverCap(id)) return null;
  const name = coerceNullableString(value.name);
  if (isOverCap(name)) return null;
  const description = coerceNullableString(value.description);
  return {
    id,
    name: name ?? id,
    ...(description ? { description } : {}),
    // lead/manager are preserved as stored; never derived from profiles.
    leadAgentId: coerceNullableString(value.leadAgentId),
    managerAgentId: coerceNullableString(value.managerAgentId),
    // memberAgentIds is derived solely from profiles in
    // normalizeOfficeHierarchyState; any input list is ignored here.
    memberAgentIds: [],
    departmentId: coerceNullableString(value.departmentId),
  };
};

const normalizeProfile = (
  key: unknown,
  value: unknown,
): AgentHierarchyProfile | null => {
  if (!isRecord(value)) return null;
  const agentId = coerceNullableString(value.agentId) ?? coerceNullableString(key);
  if (!agentId || isOverCap(agentId)) return null;
  const role = normalizeRole(value.role);
  const reportsToAgentId = coerceNullableString(value.reportsToAgentId);
  const teamId = coerceNullableString(value.teamId);
  const departmentId = coerceNullableString(value.departmentId);
  const model = coerceNullableString(value.model);
  return {
    agentId,
    role,
    reportsToAgentId:
      isOverCap(reportsToAgentId) || reportsToAgentId === agentId
        ? null
        : reportsToAgentId,
    teamId: isOverCap(teamId) ? null : teamId,
    departmentId: isOverCap(departmentId) ? null : departmentId,
    ...(model && !isOverCap(model) ? { model } : {}),
    // Flags are recomputed from role; stored input flags are not trusted.
    ...hierarchyFlagsForRole(role),
  };
};

/** Null reportsTo for profiles that are part of a cycle (dangling targets allowed). */
const breakReportsToCycles = (byAgentId: Record<string, AgentHierarchyProfile>) => {
  const cyclic = new Set<string>();
  for (const startId of Object.keys(byAgentId)) {
    const path: string[] = [];
    const indexInPath = new Map<string, number>();
    let current: string | null = startId;
    while (current && byAgentId[current] && !indexInPath.has(current)) {
      indexInPath.set(current, path.length);
      path.push(current);
      const next: string | null = byAgentId[current]?.reportsToAgentId ?? null;
      // Dangling reportsTo (unknown agentId) is allowed: normalize has no
      // agent registry, so a missing target simply ends the walk.
      current = next && byAgentId[next] ? next : null;
    }
    if (current && indexInPath.has(current)) {
      for (const id of path.slice(indexInPath.get(current))) cyclic.add(id);
    }
  }
  for (const id of cyclic) {
    const profile = byAgentId[id];
    if (profile) profile.reportsToAgentId = null;
  }
};

/**
 * Tolerant parser for untrusted hierarchy state: invalid roles become
 * "member", duplicate team ids keep the first entry, and missing/empty
 * teams are seeded with DEFAULT_OFFICE_TEAMS.
 * Caps (CR2-11): max 500 profiles, 100 teams, 500 members/team; primary
 * id/name/agentId over 128 chars drop the entry, over-cap optional
 * reportsTo/teamId/departmentId are nulled. memberAgentIds is derived solely from
 * normalized profiles (input lists ignored); lead/manager are untouched.
 * Profile teamId not in teams becomes null; reportsTo self/cycle becomes
 * null; dangling reportsTo to an unknown agentId is allowed (no registry).
 */
export function normalizeOfficeHierarchyState(input: unknown): OfficeHierarchyState {
  if (!isRecord(input)) {
    return { byAgentId: {}, teams: cloneDefaultTeams() };
  }

  const seenTeamIds = new Set<string>();
  const teams: OfficeTeam[] = [];
  if (Array.isArray(input.teams)) {
    for (const rawTeam of input.teams) {
      if (teams.length >= MAX_TEAMS) break;
      const team = normalizeTeam(rawTeam);
      if (!team || seenTeamIds.has(team.id)) continue;
      seenTeamIds.add(team.id);
      teams.push(team);
    }
  }
  const effectiveTeams = teams.length > 0 ? teams : cloneDefaultTeams();
  const teamIds = new Set(effectiveTeams.map((team) => team.id));

  const byAgentId: Record<string, AgentHierarchyProfile> = {};
  if (isRecord(input.byAgentId)) {
    for (const [key, rawProfile] of Object.entries(input.byAgentId)) {
      if (Object.keys(byAgentId).length >= MAX_PROFILES) break;
      const profile = normalizeProfile(key, rawProfile);
      if (!profile || byAgentId[profile.agentId]) continue;
      if (profile.teamId && !teamIds.has(profile.teamId)) {
        profile.teamId = null;
      }
      byAgentId[profile.agentId] = profile;
    }
  }

  breakReportsToCycles(byAgentId);

  // Derive memberAgentIds solely from normalized profiles, in profile order.
  for (const team of effectiveTeams) {
    team.memberAgentIds = [];
  }
  for (const profile of Object.values(byAgentId)) {
    if (!profile.teamId) continue;
    const team = effectiveTeams.find((entry) => entry.id === profile.teamId);
    if (team && team.memberAgentIds.length < MAX_MEMBERS_PER_TEAM) {
      team.memberAgentIds.push(profile.agentId);
    }
  }

  const updatedAt = coerceNullableString(input.updatedAt) ?? undefined;
  return {
    byAgentId,
    teams: effectiveTeams,
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function agentTeam(
  state: OfficeHierarchyState,
  agentId: string,
): OfficeTeam | null {
  if (!state || typeof agentId !== "string") return null;
  const id = agentId.trim();
  if (!id) return null;
  const teams = Array.isArray(state.teams) ? state.teams : [];
  const profileTeamId = coerceNullableString(state.byAgentId?.[id]?.teamId);
  if (profileTeamId) {
    const byProfile = teams.find((team) => team.id === profileTeamId);
    if (byProfile) return byProfile;
  }
  return (
    teams.find(
      (team) =>
        Array.isArray(team.memberAgentIds) && team.memberAgentIds.includes(id),
    ) ?? null
  );
}

/** Members come from the team's memberAgentIds plus profiles assigned via teamId. */
export function teamMembers(state: OfficeHierarchyState, teamId: string): string[] {
  if (!state || typeof teamId !== "string") return [];
  const id = teamId.trim();
  if (!id) return [];
  const members: string[] = [];
  const seen = new Set<string>();
  const push = (value: unknown) => {
    const memberId = coerceNullableString(value);
    if (!memberId || seen.has(memberId)) return;
    seen.add(memberId);
    members.push(memberId);
  };
  const team = Array.isArray(state.teams)
    ? state.teams.find((entry) => entry.id === id)
    : undefined;
  if (team) {
    for (const memberId of team.memberAgentIds ?? []) push(memberId);
  }
  if (state.byAgentId && isRecord(state.byAgentId)) {
    for (const [key, profile] of Object.entries(state.byAgentId)) {
      if (!profile || coerceNullableString(profile.teamId) !== id) continue;
      push(profile.agentId ?? key);
    }
  }
  return members;
}

/**
 * Validated department of an agent (CR4-10, single resolver):
 * 1. profile.departmentId when non-empty and validated — a team with
 *    id === departmentId exists, or departmentId equals profile.teamId;
 * 2. otherwise, when profile.teamId matches an existing team, that team's
 *    departmentId ?? team id;
 * 3. otherwise null — blank/unknown team never falls back to raw ids, and
 *    a dangling departmentId (!= teamId, no such team) is rejected.
 */
export function departmentOfAgentId(
  state: OfficeHierarchyState,
  agentId: string,
): string | null {
  if (!state || typeof agentId !== "string") return null;
  const id = agentId.trim();
  if (!id) return null;
  const profile =
    state.byAgentId && isRecord(state.byAgentId) ? state.byAgentId[id] : undefined;
  if (!profile) return null;
  const teams = Array.isArray(state.teams) ? state.teams : [];
  const departmentId = coerceNullableString(profile.departmentId);
  const teamId = coerceNullableString(profile.teamId);
  if (
    departmentId &&
    (departmentId === teamId ||
      teams.some((team) => coerceNullableString(team?.id) === departmentId))
  ) {
    return departmentId;
  }
  if (teamId) {
    const team = teams.find(
      (entry) => coerceNullableString(entry?.id) === teamId,
    );
    if (team) {
      return (
        coerceNullableString(team.departmentId) ??
        coerceNullableString(team.id)
      );
    }
  }
  return null;
}

/**
 * Resolved lead for a department, deterministic: the matching team's
 * leadAgentId first, then the lexicographically smallest manager profile
 * in the department, then the smallest lead profile there. A team matches
 * by id (default team ids equal department ids) or by its departmentId.
 * Profiles count as in-department via departmentOfAgentId.
 */
export function resolveDepartmentLeadId(
  state: OfficeHierarchyState,
  departmentId: string,
): string | null {
  if (!state || typeof departmentId !== "string") return null;
  const deptId = departmentId.trim();
  if (!deptId) return null;

  const teams = Array.isArray(state.teams) ? state.teams : [];
  const team =
    teams.find((entry) => coerceNullableString(entry?.id) === deptId) ??
    teams.find((entry) => coerceNullableString(entry?.departmentId) === deptId);
  const teamLead = coerceNullableString(team?.leadAgentId);
  if (teamLead) return teamLead;

  const entries =
    state.byAgentId && isRecord(state.byAgentId)
      ? Object.entries(state.byAgentId)
      : [];
  const smallestForRole = (role: OfficeHierarchyRole): string | null => {
    const ids = entries
      .filter(
        ([key, profile]) =>
          Boolean(profile) &&
          profile.role === role &&
          departmentOfAgentId(state, profile.agentId ?? key) === deptId,
      )
      .map(([key, profile]) => coerceNullableString(profile.agentId) ?? key)
      .filter((id): id is string => Boolean(id))
      .sort();
    return ids[0] ?? null;
  };
  return smallestForRole("manager") ?? smallestForRole("lead");
}

/**
 * True when the agent is the resolved lead of the given department, or of
 * its own department (from departmentOfAgentId) when none is given.
 */
export function isDepartmentLead(
  state: OfficeHierarchyState,
  agentId: string,
  departmentId?: string,
): boolean {
  if (!state || typeof agentId !== "string") return false;
  const id = agentId.trim();
  if (!id) return false;
  const deptId =
    departmentId === undefined
      ? departmentOfAgentId(state, id)
      : coerceNullableString(departmentId);
  if (!deptId) return false;
  return resolveDepartmentLeadId(state, deptId) === id;
}
