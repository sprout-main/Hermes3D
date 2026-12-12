import {
  departmentRoleClassForRole,
  guidelinesForRole,
  isDepartmentId,
  OFFICE_DEPARTMENT_BY_ID,
  type DepartmentId,
} from "./departments";
import {
  resolveDepartmentLeadId,
  type OfficeHierarchyRole,
  type OfficeHierarchyState,
} from "./hierarchy";

/** Profile draft for a spawned agent (team id === department id). */
export interface SpawnProfileDraft {
  role: OfficeHierarchyRole;
  teamId: DepartmentId;
  departmentId: DepartmentId;
  reportsToAgentId: string;
  model?: string;
}

export interface SpawnOrder {
  departmentId: DepartmentId;
  fromLeadId: string;
  roleNeeded: OfficeHierarchyRole;
  roleClass: OfficeHierarchyRole;
  title: string;
  characteristics: string;
  model?: string;
  taskSummary: string;
  /** Numbered guidelines for the receiving department and role class. */
  guidelines: string[];
  profile: SpawnProfileDraft;
}

export interface BuildSpawnOrderOptions {
  roleClass?: OfficeHierarchyRole;
  title?: string;
  characteristics?: string;
  model?: string;
}

const SPAWN_ROLE_CLASSES: readonly OfficeHierarchyRole[] = [
  "owner",
  "executive",
  "manager",
  "lead",
  "member",
  "contractor",
  "intern",
];

const normalizeRoleClass = (value: unknown): OfficeHierarchyRole =>
  typeof value === "string" &&
  (SPAWN_ROLE_CLASSES as readonly string[]).includes(value.trim())
    ? (value.trim() as OfficeHierarchyRole)
    : "member";

const trimmedOrEmpty = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

/**
 * A lead may spawn only when canDelegate is true and they are either an
 * owner/executive (any department) or the RESOLVED department lead
 * (resolveDepartmentLeadId: team leadAgentId, else smallest manager in the
 * department, else smallest lead). A manager/lead-role agent who is not the
 * resolved lead cannot spawn. Spawning a lead-class role (roleClass "lead",
 * plus manager/owner/executive class aliases) is allowed ONLY when the
 * spawner profile role is owner/executive; member/contractor/intern
 * roleClasses follow the existing resolved-lead or owner/executive rules.
 */
export function canLeadSpawn(
  state: OfficeHierarchyState,
  leadAgentId: string,
  departmentId: DepartmentId,
  roleClass: OfficeHierarchyRole = "member",
): boolean {
  const leadId = typeof leadAgentId === "string" ? leadAgentId.trim() : "";
  if (!leadId || !isDepartmentId(departmentId) || !state?.byAgentId) return false;
  const profile = state.byAgentId[leadId];
  if (!profile) return false;
  if (profile.canDelegate !== true) return false;
  if (profile.role === "owner" || profile.role === "executive") return true;
  if (departmentRoleClassForRole(normalizeRoleClass(roleClass)) === "lead") {
    return false;
  }
  if (profile.role !== "manager" && profile.role !== "lead") return false;
  return resolveDepartmentLeadId(state, departmentId) === leadId;
}

/** Null when the lead cannot spawn in the department or the task is empty. */
export function buildSpawnOrder(
  state: OfficeHierarchyState,
  leadAgentId: string,
  departmentId: DepartmentId,
  taskSummary: string,
  opts?: BuildSpawnOrderOptions,
): SpawnOrder | null {
  const leadId = typeof leadAgentId === "string" ? leadAgentId.trim() : "";
  const task = typeof taskSummary === "string" ? taskSummary.trim() : "";
  if (!task) return null;
  const roleClass = normalizeRoleClass(opts?.roleClass);
  if (!canLeadSpawn(state, leadId, departmentId, roleClass)) return null;
  const departmentName = OFFICE_DEPARTMENT_BY_ID[departmentId].name;
  const defaultTitleByRoleClass: Record<string, string> = {
    lead: `${departmentName} Lead`,
    contractor: `${departmentName} Contractor`,
    intern: `${departmentName} Intern`,
    member: `${departmentName} Member`,
  };
  const defaultTitle =
    defaultTitleByRoleClass[departmentRoleClassForRole(roleClass)] ??
    `${departmentName} Member`;
  const title = trimmedOrEmpty(opts?.title) || defaultTitle;
  const characteristics = trimmedOrEmpty(opts?.characteristics) || task;
  const model = trimmedOrEmpty(opts?.model) || undefined;
  return {
    departmentId,
    fromLeadId: leadId,
    roleNeeded: roleClass,
    roleClass,
    title,
    characteristics,
    ...(model ? { model } : {}),
    taskSummary: task,
    guidelines: guidelinesForRole(
      departmentId,
      departmentRoleClassForRole(roleClass),
    ),
    profile: {
      role: roleClass,
      teamId: departmentId,
      departmentId,
      reportsToAgentId: leadId,
      ...(model ? { model } : {}),
    },
  };
}
