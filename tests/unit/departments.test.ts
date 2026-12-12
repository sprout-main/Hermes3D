import { describe, expect, it } from "vitest";

import {
  OFFICE_DEPARTMENTS,
  OFFICE_DEPARTMENT_BY_ID,
  departmentForAgent,
  departmentRoleClassForRole,
  departmentRoster,
  isDepartmentId,
  resolveMemberGuidelines,
  withDemoDepartmentLeadProfiles,
} from "@/lib/office/departments";
import {
  DEFAULT_OFFICE_TEAMS,
  profileForRole,
  type OfficeHierarchyState,
  type OfficeTeam,
} from "@/lib/office/hierarchy";
import {
  OFFICE_DEPARTMENT_DESKS,
  OFFICE_DEPARTMENT_DESK_IDS,
  OFFICE_DEPARTMENT_DESK_ID_LIST,
  ensureOfficeDepartmentAreas,
  materializeDefaults,
} from "@/features/retro-office/core/furnitureDefaults";
import { ITEM_FOOTPRINT } from "@/features/retro-office/core/geometry";
import type { FurnitureItem } from "@/features/retro-office/core/types";
import {
  CANVAS_H,
  CANVAS_W,
  DEPARTMENT_AREAS_MIGRATION_KEY,
  QA_LAB_END_X,
} from "@/features/retro-office/core/constants";
import {
  hasDepartmentAreasMigrationApplied,
  markDepartmentAreasMigrationApplied,
} from "@/features/retro-office/core/persistence";

const makeState = (params: {
  profiles: ReturnType<typeof profileForRole>[];
  teams?: OfficeTeam[];
}): OfficeHierarchyState => ({
  byAgentId: Object.fromEntries(params.profiles.map((p) => [p.agentId, p])),
  teams: params.teams ?? DEFAULT_OFFICE_TEAMS.map((t) => ({ ...t })),
});

const withTeamLead = (teamId: string, leadAgentId: string): OfficeTeam[] =>
  DEFAULT_OFFICE_TEAMS.map((team) =>
    team.id === teamId
      ? { ...team, leadAgentId, memberAgentIds: [...team.memberAgentIds] }
      : { ...team, memberAgentIds: [...team.memberAgentIds] },
  );

describe("OFFICE_DEPARTMENTS contract", () => {
  it("lists the five departments with exact colors, places, and charters", () => {
    expect(OFFICE_DEPARTMENTS).toEqual([
      {
        id: "strategy",
        name: "Strategy",
        charter: "Priorities, roadmap, and standups",
        color: "#f59e0b",
        placeId: "meeting_room",
      },
      {
        id: "architecture",
        name: "Architecture",
        charter: "Runtime, settings, and trust boundary",
        color: "#2563eb",
        placeId: "server_room",
      },
      {
        id: "agents",
        name: "Agents",
        charter: "Gateway adapters, skills, and delegation",
        color: "#9333ea",
        placeId: "server_room",
      },
      {
        id: "experience",
        name: "Experience",
        charter: "3D/2D office experience",
        color: "#ec4899",
        placeId: "jukebox",
      },
      {
        id: "verification",
        name: "Verification",
        charter: "QA gate and compliance",
        color: "#22c55e",
        placeId: "qa_lab",
      },
    ]);
    expect(OFFICE_DEPARTMENT_BY_ID.verification.color).toBe("#22c55e");
    expect(isDepartmentId("agents")).toBe(true);
    expect(isDepartmentId("revenue")).toBe(false);
    expect(isDepartmentId(null)).toBe(false);
  });
});

describe("departmentForAgent", () => {
  it("prefers an explicit departmentId over teamId", () => {
    const state = makeState({
      profiles: [
        profileForRole("a1", "member", { departmentId: "agents", teamId: "strategy" }),
      ],
    });
    expect(departmentForAgent(state, "a1")).toBe("agents");
  });

  it("falls back to a valid teamId department", () => {
    const state = makeState({
      profiles: [profileForRole("a1", "member", { teamId: "verification" })],
    });
    expect(departmentForAgent(state, " a1 ")).toBe("verification");
  });

  it("returns null for invalid ids and missing profiles", () => {
    const state = makeState({
      profiles: [
        profileForRole("a1", "member", { departmentId: "revenue", teamId: "nope" }),
      ],
    });
    expect(departmentForAgent(state, "a1")).toBeNull();
    expect(departmentForAgent(state, "missing")).toBeNull();
    expect(departmentForAgent(state, "")).toBeNull();
  });
});

describe("departmentRoster lead resolution precedence", () => {
  it("prefers the team's explicit leadAgentId over a manager profile", () => {
    const state = makeState({
      profiles: [
        profileForRole("mgr-1", "manager", { departmentId: "agents" }),
        profileForRole("demo-lead-agents", "lead", { departmentId: "agents" }),
      ],
      teams: withTeamLead("agents", "demo-lead-agents"),
    });
    const roster = departmentRoster(state, ["mgr-1", "demo-lead-agents"], "agents");
    expect(roster.leadAgentId).toBe("demo-lead-agents");
    expect(roster.department.id).toBe("agents");
  });

  it("prefers a manager profile over a lead profile among live agents", () => {
    const state = makeState({
      profiles: [
        profileForRole("lead-1", "lead", { departmentId: "strategy" }),
        profileForRole("mgr-1", "manager", { departmentId: "strategy" }),
      ],
    });
    expect(departmentRoster(state, ["lead-1", "mgr-1"], "strategy").leadAgentId).toBe(
      "mgr-1",
    );
  });

  it("uses a deterministic sorted fallback among same-role profiles", () => {
    const state = makeState({
      profiles: [
        profileForRole("z-lead", "lead", { departmentId: "experience" }),
        profileForRole("a-lead", "lead", { departmentId: "experience" }),
      ],
    });
    expect(
      departmentRoster(state, ["z-lead", "a-lead"], "experience").leadAgentId,
    ).toBe("a-lead");
  });

  it("returns null lead when no team lead or manager/lead profile exists", () => {
    const state = makeState({
      profiles: [profileForRole("m1", "member", { departmentId: "verification" })],
    });
    expect(departmentRoster(state, ["m1"], "verification").leadAgentId).toBeNull();
  });

  it("lists only live agentIds in the department, deduped, with role/reportsTo/guidelines", () => {
    const state = makeState({
      profiles: [
        profileForRole("lead-1", "lead", {
          departmentId: "architecture",
          reportsToAgentId: "owner-1",
        }),
        profileForRole("m1", "member", {
          departmentId: "architecture",
          reportsToAgentId: "lead-1",
        }),
        profileForRole("other", "member", { departmentId: "agents" }),
      ],
    });
    const roster = departmentRoster(
      state,
      ["lead-1", "m1", "m1", "other", "ghost"],
      "architecture",
    );
    // CR4-14: lead is excluded from members (kept in leadAgentId only).
    expect(roster.leadAgentId).toBe("lead-1");
    expect(roster.members.map((m) => m.agentId)).toEqual(["m1"]);
    expect(roster.members[0]).toMatchObject({
      agentId: "m1",
      role: "member",
      reportsToAgentId: "lead-1",
    });
    expect(roster.members[0]?.guidelines[0]).toBe(
      "1.1 Department charter (Architecture): Runtime, settings, and trust boundary",
    );
    expect(roster.members[0]?.guidelines[1]).toContain("assigned scope");
  });
});

describe("resolveMemberGuidelines", () => {
  it("gives lead-class agents charter-prefixed lead rules and profile flags", () => {
    const state = makeState({
      profiles: [
        profileForRole("demo-lead-strategy", "manager", {
          departmentId: "strategy",
        }),
      ],
      teams: withTeamLead("strategy", "demo-lead-strategy"),
    });
    const guidelines = resolveMemberGuidelines(state, "demo-lead-strategy");
    expect(guidelines).toMatchObject({
      departmentId: "strategy",
      leadAgentId: "demo-lead-strategy",
      roleClass: "lead",
      canDelegate: true,
      canReview: true,
      canApprove: false,
      canCallMeetings: true,
    });
    expect(guidelines.rules[0]).toContain("Department charter (Strategy)");
    expect(guidelines.rules.join("\n")).toContain("Own outcomes");
    expect(guidelines.rules.join("\n")).toContain("Review member work");
    expect(guidelines.rules.join("\n")).toContain("spawn orders");
    expect(guidelines.rules.join("\n")).toContain("Escalate conflicts to the Team Leader");
    expect(guidelines.rules.map((r) => r.slice(0, 3))).toEqual([
      "1.1",
      "1.2",
      "1.3",
      "1.4",
      "1.5",
    ]);
  });

  it("gives members scope/metrics/review rules", () => {
    const state = makeState({
      profiles: [
        profileForRole("m1", "member", { departmentId: "experience" }),
      ],
    });
    const guidelines = resolveMemberGuidelines(state, "m1");
    expect(guidelines.roleClass).toBe("member");
    expect(guidelines.canDelegate).toBe(false);
    expect(guidelines.rules).toEqual([
      "1.1 Department charter (Experience): 3D/2D office experience",
      "1.2 Work only on the assigned scope and owned paths.",
      "1.3 Report exact metrics (counts and test results).",
      "1.4 Request review from your lead before claiming done.",
    ]);
  });

  it("gives contractors read-only rules and interns supervised rules", () => {
    const state = makeState({
      profiles: [
        profileForRole("c1", "contractor", { departmentId: "verification" }),
        profileForRole("i1", "intern", { departmentId: "verification" }),
      ],
    });
    const contractor = resolveMemberGuidelines(state, "c1");
    expect(contractor.roleClass).toBe("contractor");
    expect(contractor.rules[1]).toContain("Read-only findings");
    const intern = resolveMemberGuidelines(state, "i1");
    expect(intern.roleClass).toBe("intern");
    expect(intern.rules[1]).toContain("Supervised work only; no delegation");
  });

  it("defaults agents without profiles to member class, no department, all flags false", () => {
    const state = makeState({ profiles: [] });
    const guidelines = resolveMemberGuidelines(state, "ghost");
    expect(guidelines).toMatchObject({
      departmentId: null,
      leadAgentId: null,
      roleClass: "member",
      canDelegate: false,
      canReview: false,
      canApprove: false,
      canCallMeetings: false,
    });
    expect(guidelines.rules[0]).toBe("1.1 Work only on the assigned scope and owned paths.");
  });

  it("maps owner/executive to the lead role class", () => {
    expect(departmentRoleClassForRole("owner")).toBe("lead");
    expect(departmentRoleClassForRole("executive")).toBe("lead");
    expect(departmentRoleClassForRole("member")).toBe("member");
  });
});

describe("withDemoDepartmentLeadProfiles (demo synthesis)", () => {
  it("synthesizes a manager profile for a present demo lead with no explicit profile", () => {
    const state = makeState({ profiles: [] });
    const next = withDemoDepartmentLeadProfiles(state, ["demo-lead-agents"]);
    expect(state.byAgentId["demo-lead-agents"]).toBeUndefined();
    expect(next.byAgentId["demo-lead-agents"]).toMatchObject({
      agentId: "demo-lead-agents",
      role: "manager",
      departmentId: "agents",
      teamId: "agents",
      reportsToAgentId: "demo-orchestrator",
      canDelegate: true,
      canReview: true,
      canApprove: false,
      canCallMeetings: true,
    });
    // Empty department team lead is filled with the demo lead.
    expect(next.teams.find((t) => t.id === "agents")?.leadAgentId).toBe(
      "demo-lead-agents",
    );
    expect(
      next.teams.find((t) => t.id === "agents")?.memberAgentIds,
    ).toContain("demo-lead-agents");
  });

  it("keeps an existing explicit profile and still fills an empty team lead", () => {
    const existing = profileForRole("demo-lead-strategy", "lead", {
      departmentId: "strategy",
      teamId: "strategy",
      reportsToAgentId: "owner-1",
    });
    const state = makeState({ profiles: [existing] });
    const next = withDemoDepartmentLeadProfiles(state, ["demo-lead-strategy"]);
    expect(next.byAgentId["demo-lead-strategy"]).toMatchObject({
      role: "lead",
      reportsToAgentId: "owner-1",
    });
    expect(next.teams.find((t) => t.id === "strategy")?.leadAgentId).toBe(
      "demo-lead-strategy",
    );
  });

  it("does not synthesize for non-demo ids or invalid demo departments", () => {
    const state = makeState({ profiles: [] });
    const next = withDemoDepartmentLeadProfiles(state, [
      "alice",
      "demo-lead-revenue",
      "demo-lead-",
      "demo-orchestrator",
    ]);
    expect(Object.keys(next.byAgentId)).toEqual([]);
    expect(
      next.teams.every((t) => t.leadAgentId === null || t.leadAgentId === undefined),
    ).toBe(true);
  });

  it("does not overwrite a non-empty team lead", () => {
    const state = makeState({
      profiles: [],
      teams: withTeamLead("agents", "someone-else"),
    });
    const next = withDemoDepartmentLeadProfiles(state, ["demo-lead-agents"]);
    expect(next.byAgentId["demo-lead-agents"]?.role).toBe("manager");
    expect(next.teams.find((t) => t.id === "agents")?.leadAgentId).toBe(
      "someone-else",
    );
  });

  it("departmentRoster applies synthesis internally and excludes the lead from members", () => {
    const state = makeState({
      profiles: [
        profileForRole("m1", "member", { departmentId: "verification" }),
      ],
    });
    const roster = departmentRoster(
      state,
      ["demo-lead-verification", "m1"],
      "verification",
    );
    expect(roster.leadAgentId).toBe("demo-lead-verification");
    expect(roster.members.map((m) => m.agentId)).toEqual(["m1"]);
  });
});

describe("department desk clusters in furnitureDefaults", () => {
  it("materializes 4 stable desks per department in the office preset", () => {
    const desks = materializeDefaults("office").filter(
      (item) => item.type === "desk_cubicle" && item._uid.startsWith("dept-"),
    );
    expect(desks.map((d) => d._uid).sort()).toEqual(
      [...OFFICE_DEPARTMENT_DESK_ID_LIST].sort(),
    );
    expect(desks.every((d) => d._uid === d.id)).toBe(true);
    for (const dept of OFFICE_DEPARTMENTS) {
      expect(OFFICE_DEPARTMENT_DESK_IDS[dept.id]).toHaveLength(4);
    }
  });


  it("keeps every department desk inside canvas bounds (CR4-02)", () => {
    const [deskW, deskH] = ITEM_FOOTPRINT.desk_cubicle ?? [100, 55];
    expect(OFFICE_DEPARTMENT_DESKS).toHaveLength(20);
    for (const desk of OFFICE_DEPARTMENT_DESKS) {
      expect(desk.x).toBeGreaterThanOrEqual(0);
      expect(desk.y).toBeGreaterThanOrEqual(0);
      expect(desk.x + deskW).toBeLessThanOrEqual(CANVAS_W);
      expect(desk.y + deskH).toBeLessThanOrEqual(CANVAS_H);
    }
    // Verification desks sit west of the QA lab end wall (reachable via
    // the QA lab west door; east of that wall is sealed by a full wall).
    for (const desk of OFFICE_DEPARTMENT_DESKS.filter((d) =>
      d._uid.startsWith("dept-verification-"),
    )) {
      expect(desk.x + deskW).toBeLessThanOrEqual(QA_LAB_END_X);
    }
  });

  it("ensureOfficeDepartmentAreas fills only missing desks and is idempotent", () => {
    const existing: FurnitureItem = {
      _uid: "keep-1",
      type: "plant",
      x: 10,
      y: 10,
    };
    const once = ensureOfficeDepartmentAreas([existing]);
    expect(once[0]).toBe(existing);
    expect(
      once.filter((i) => i._uid.startsWith("dept-")).map((i) => i._uid).sort(),
    ).toEqual([...OFFICE_DEPARTMENT_DESK_ID_LIST].sort());
    const twice = ensureOfficeDepartmentAreas(once);
    expect(twice).toBe(once);
    // A desk moved by the user (same stable id, new position) is untouched.
    const moved = once.map((i) =>
      i._uid === "dept-agents-desk-1" ? { ...i, x: 999 } : i,
    );
    const afterMoved = ensureOfficeDepartmentAreas(moved);
    expect(afterMoved).toBe(moved);
    expect(afterMoved.find((i) => i._uid === "dept-agents-desk-1")?.x).toBe(999);
  });

  it("does not resurrect deliberately deleted desks once the migration flag is marked (CR4-01)", () => {
    const withDesks = ensureOfficeDepartmentAreas([]);
    const withoutOne = withDesks.filter(
      (item) => item._uid !== "dept-agents-desk-1",
    );
    markDepartmentAreasMigrationApplied();
    try {
      expect(hasDepartmentAreasMigrationApplied()).toBe(true);
      expect(ensureOfficeDepartmentAreas(withoutOne)).toBe(withoutOne);
    } finally {
      try {
        localStorage.removeItem(DEPARTMENT_AREAS_MIGRATION_KEY);
      } catch {
        // jsdom storage unavailable; nothing leaked to clean up.
      }
    }
    expect(hasDepartmentAreasMigrationApplied()).toBe(false);
    expect(
      ensureOfficeDepartmentAreas(withoutOne).some(
        (item) => item._uid === "dept-agents-desk-1",
      ),
    ).toBe(true);
  });
});