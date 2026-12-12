import {
  guidelinesForRole,
  isDepartmentId,
  type DepartmentId,
} from "./departments";
import { resolveDepartmentLeadId, type OfficeHierarchyState } from "./hierarchy";

/** Profile draft for a spawned member (team id === department id). */
export interface SpawnProfileDraft {
  role: "member";
  teamId: DepartmentId;
  departmentId: DepartmentId;
  reportsToAgentId: string;
}

export interface SpawnOrder {
  departmentId: DepartmentId;
  fromLeadId: string;
  roleNeeded: "member";
  taskSummary: string;
  /** Numbered member guidelines for the receiving department. */
  guidelines: string[];
  profile: SpawnProfileDraft;
}

/**
 * A lead may spawn only when canDelegate is true and they are either an
 * owner/executive (any department) or the RESOLVED department lead
 * (resolveDepartmentLeadId: team leadAgentId, else smallest manager in the
 * department, else smallest lead). A manager/lead-role agent who is not the
 * resolved lead cannot spawn.
 */
export function canLeadSpawn(
  state: OfficeHierarchyState,
  leadAgentId: string,
  departmentId: DepartmentId,
): boolean {
  const leadId = typeof leadAgentId === "string" ? leadAgentId.trim() : "";
  if (!leadId || !isDepartmentId(departmentId) || !state?.byAgentId) return false;
  const profile = state.byAgentId[leadId];
  if (!profile) return false;
  if (profile.canDelegate !== true) return false;
  if (profile.role === "owner" || profile.role === "executive") return true;
  if (profile.role !== "manager" && profile.role !== "lead") return false;
  return resolveDepartmentLeadId(state, departmentId) === leadId;
}

/** Null when the lead cannot spawn in the department or the task is empty. */
export function buildSpawnOrder(
  state: OfficeHierarchyState,
  leadAgentId: string,
  departmentId: DepartmentId,
  taskSummary: string,
): SpawnOrder | null {
  const leadId = typeof leadAgentId === "string" ? leadAgentId.trim() : "";
  const task = typeof taskSummary === "string" ? taskSummary.trim() : "";
  if (!task) return null;
  if (!canLeadSpawn(state, leadId, departmentId)) return null;
  return {
    departmentId,
    fromLeadId: leadId,
    roleNeeded: "member",
    taskSummary: task,
    guidelines: guidelinesForRole(departmentId, "member"),
    profile: {
      role: "member",
      teamId: departmentId,
      departmentId,
      reportsToAgentId: leadId,
    },
  };
}