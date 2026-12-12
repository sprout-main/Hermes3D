import { describe, expect, it } from "vitest";

import { buildSpawnOrder, canLeadSpawn } from "@/lib/office/departmentSpawn";
import {
  suggestedDemoProfile,
  withDemoAgentProfiles,
  withDemoDepartmentLeadProfiles,
  type DepartmentId,
} from "@/lib/office/departments";
import {
  DEFAULT_OFFICE_TEAMS,
  profileForRole,
  type OfficeHierarchyState,
  type OfficeTeam,
} from "@/lib/office/hierarchy";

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

const asDepartmentId = (value: string): DepartmentId => value as DepartmentId;

describe("canLeadSpawn", () => {
  it("allows a manager/lead with canDelegate in their own department", () => {
    const state = makeState({
      profiles: [
        profileForRole("demo-lead-architecture", "lead", {
          departmentId: "architecture",
        }),
      ],
    });
    expect(canLeadSpawn(state, "demo-lead-architecture", "architecture")).toBe(true);
    expect(canLeadSpawn(state, " demo-lead-architecture ", "architecture")).toBe(true);
  });

  it("denies members, contractors, and interns", () => {
    const state = makeState({
      profiles: [
        profileForRole("m1", "member", { departmentId: "agents" }),
        profileForRole("c1", "contractor", { departmentId: "agents" }),
        profileForRole("i1", "intern", { departmentId: "agents" }),
      ],
    });
    expect(canLeadSpawn(state, "m1", "agents")).toBe(false);
    expect(canLeadSpawn(state, "c1", "agents")).toBe(false);
    expect(canLeadSpawn(state, "i1", "agents")).toBe(false);
  });

  it("denies a lead whose canDelegate flag is false", () => {
    const profile = profileForRole("lead-1", "lead", { departmentId: "strategy" });
    const state = makeState({ profiles: [{ ...profile, canDelegate: false }] });
    expect(canLeadSpawn(state, "lead-1", "strategy")).toBe(false);
  });

  it("denies a manager who is not the resolved department lead", () => {
    const state = makeState({
      profiles: [
        profileForRole("a-manager", "manager", { departmentId: "agents" }),
        profileForRole("b-manager", "manager", { departmentId: "agents" }),
      ],
      teams: withTeamLead("agents", "a-manager"),
    });
    expect(canLeadSpawn(state, "a-manager", "agents")).toBe(true);
    expect(canLeadSpawn(state, "b-manager", "agents")).toBe(false);
  });

  it("allows an owner to spawn cross-department", () => {
    const state = makeState({
      profiles: [
        profileForRole("owner-1", "owner", { departmentId: "strategy" }),
      ],
    });
    expect(canLeadSpawn(state, "owner-1", "verification")).toBe(true);
    expect(canLeadSpawn(state, "owner-1", "agents")).toBe(true);
  });

  it("denies cross-department spawns without a team-lead match", () => {
    const state = makeState({
      profiles: [
        profileForRole("demo-lead-strategy", "manager", {
          departmentId: "strategy",
        }),
      ],
    });
    expect(canLeadSpawn(state, "demo-lead-strategy", "verification")).toBe(false);
  });

  it("allows a cross-department spawn when the agent is the team's explicit lead", () => {
    const state = makeState({
      profiles: [
        profileForRole("demo-lead-strategy", "manager", {
          departmentId: "strategy",
        }),
      ],
      teams: withTeamLead("verification", "demo-lead-strategy"),
    });
    expect(canLeadSpawn(state, "demo-lead-strategy", "verification")).toBe(true);
  });

  it("matches department via teamId fallback on the profile", () => {
    const state = makeState({
      profiles: [profileForRole("lead-1", "lead", { teamId: "experience" })],
    });
    expect(canLeadSpawn(state, "lead-1", "experience")).toBe(true);
  });

  it("denies unknown agents, empty ids, and invalid departments", () => {
    const state = makeState({
      profiles: [
        profileForRole("lead-1", "lead", { departmentId: "strategy" }),
      ],
    });
    expect(canLeadSpawn(state, "ghost", "strategy")).toBe(false);
    expect(canLeadSpawn(state, "", "strategy")).toBe(false);
    expect(canLeadSpawn(state, "lead-1", asDepartmentId("revenue"))).toBe(false);
  });
});

describe("buildSpawnOrder", () => {
  const state = makeState({
    profiles: [
      profileForRole("demo-lead-verification", "lead", {
        departmentId: "verification",
      }),
      profileForRole("m1", "member", { departmentId: "verification" }),
    ],
  });

  it("builds a member spawn order with profile draft and charter guidelines", () => {
    const order = buildSpawnOrder(
      state,
      "demo-lead-verification",
      "verification",
      "  Run the color semantics guard  ",
    );
    expect(order).toEqual({
      departmentId: "verification",
      fromLeadId: "demo-lead-verification",
      roleNeeded: "member",
      roleClass: "member",
      title: "Verification Member",
      characteristics: "Run the color semantics guard",
      taskSummary: "Run the color semantics guard",
      guidelines: [
        "1.1 Department charter (Verification): QA gate and compliance",
        "1.2 Work only on the assigned scope and owned paths.",
        "1.3 Report exact metrics (counts and test results).",
        "1.4 Request review from your lead before claiming done.",
      ],
      profile: {
        role: "member",
        teamId: "verification",
        departmentId: "verification",
        reportsToAgentId: "demo-lead-verification",
      },
    });
  });

  it("returns null for empty tasks and unauthorized leads", () => {
    expect(buildSpawnOrder(state, "demo-lead-verification", "verification", "   ")).toBeNull();
    expect(buildSpawnOrder(state, "m1", "verification", "Do a thing")).toBeNull();
    expect(buildSpawnOrder(state, "ghost", "verification", "Do a thing")).toBeNull();
    expect(
      buildSpawnOrder(state, "demo-lead-verification", "strategy", "Do a thing"),
    ).toBeNull();
  });

  it("defaults roleClass/title/characteristics and honors explicit opts", () => {
    const contractor = buildSpawnOrder(
      state,
      "demo-lead-verification",
      "verification",
      "Audit the guard",
      {
        roleClass: "contractor",
        title: "Guard Auditor",
        characteristics: "Read-only audit",
      },
    );
    expect(contractor?.roleClass).toBe("contractor");
    expect(contractor?.roleNeeded).toBe("contractor");
    expect(contractor?.title).toBe("Guard Auditor");
    expect(contractor?.characteristics).toBe("Read-only audit");
    expect(contractor?.profile.role).toBe("contractor");
    expect(contractor?.guidelines).toEqual([
      "1.1 Department charter (Verification): QA gate and compliance",
      "1.2 Read-only findings: report findings, do not mutate.",
    ]);
  });

  it("denies lead roleClass for a manager spawner and allows it for owner/executive", () => {
    const ownerState = makeState({
      profiles: [
        profileForRole("demo-lead-verification", "lead", {
          departmentId: "verification",
        }),
        profileForRole("owner-1", "owner", { departmentId: "strategy" }),
        profileForRole("exec-1", "executive", {}),
      ],
    });
    expect(
      canLeadSpawn(ownerState, "demo-lead-verification", "verification", "lead"),
    ).toBe(false);
    expect(canLeadSpawn(ownerState, "demo-lead-verification", "verification", "member")).toBe(true);
    expect(canLeadSpawn(ownerState, "demo-lead-verification", "verification", "contractor")).toBe(true);
    expect(canLeadSpawn(ownerState, "demo-lead-verification", "verification", "intern")).toBe(true);
    expect(canLeadSpawn(ownerState, "owner-1", "verification", "lead")).toBe(true);
    expect(canLeadSpawn(ownerState, "exec-1", "verification", "lead")).toBe(true);
    expect(
      buildSpawnOrder(ownerState, "demo-lead-verification", "verification", "task", {
        roleClass: "lead",
      }),
    ).toBeNull();
    const leadPacket = buildSpawnOrder(ownerState, "owner-1", "verification", "task", {
      roleClass: "lead",
    });
    expect(leadPacket?.roleClass).toBe("lead");
    expect(leadPacket?.profile.role).toBe("lead");
    expect(leadPacket?.title).toBe("Verification Lead");
    expect(leadPacket?.characteristics).toBe("task");
  });

  it("defaults title by roleClass", () => {
    const ownerState = makeState({
      profiles: [
        profileForRole("owner-1", "owner", { departmentId: "strategy" }),
      ],
    });
    expect(
      buildSpawnOrder(ownerState, "owner-1", "verification", "task", {
        roleClass: "lead",
      })?.title,
    ).toBe("Verification Lead");
    expect(
      buildSpawnOrder(ownerState, "owner-1", "verification", "task", {
        roleClass: "contractor",
      })?.title,
    ).toBe("Verification Contractor");
    expect(
      buildSpawnOrder(ownerState, "owner-1", "verification", "task", {
        roleClass: "intern",
      })?.title,
    ).toBe("Verification Intern");
    expect(
      buildSpawnOrder(ownerState, "owner-1", "verification", "task", {
        roleClass: "member",
      })?.title,
    ).toBe("Verification Member");
    expect(
      buildSpawnOrder(ownerState, "owner-1", "verification", "task")?.title,
    ).toBe("Verification Member");
  });
});

describe("withDemoAgentProfiles (demo synthesis generalization)", () => {
  const ALL_DEMO_IDS = [
    "demo-orchestrator",
    "demo-researcher",
    "demo-builder",
    "demo-lead-strategy",
    "demo-lead-architecture",
    "demo-lead-agents",
    "demo-lead-experience",
    "demo-lead-verification",
  ];

  it("synthesizes all 8 demo profiles and fills empty team leads", () => {
    const state = makeState({ profiles: [] });
    const next = withDemoAgentProfiles(state, ALL_DEMO_IDS);
    expect(Object.keys(state.byAgentId)).toEqual([]);
    expect(Object.keys(next.byAgentId).sort()).toEqual([...ALL_DEMO_IDS].sort());
    expect(next.byAgentId["demo-orchestrator"]).toMatchObject({
      role: "executive",
      teamId: null,
      departmentId: null,
      reportsToAgentId: null,
      canDelegate: true,
    });
    expect(next.byAgentId["demo-researcher"]).toMatchObject({
      role: "member",
      teamId: "strategy",
      departmentId: "strategy",
      reportsToAgentId: "demo-lead-strategy",
    });
    expect(next.byAgentId["demo-builder"]).toMatchObject({
      role: "member",
      teamId: "experience",
      departmentId: "experience",
      reportsToAgentId: "demo-lead-experience",
    });
    for (const dept of ["strategy", "architecture", "agents", "experience", "verification"]) {
      expect(next.byAgentId[`demo-lead-${dept}`]).toMatchObject({
        role: "manager",
        teamId: dept,
        departmentId: dept,
        reportsToAgentId: "demo-orchestrator",
      });
      expect(next.teams.find((t) => t.id === dept)?.leadAgentId).toBe(`demo-lead-${dept}`);
    }
    // Deprecated alias produces the same synthesis.
    const aliased = withDemoDepartmentLeadProfiles(state, ALL_DEMO_IDS);
    expect(Object.keys(aliased.byAgentId).sort()).toEqual([...ALL_DEMO_IDS].sort());
    expect(aliased.byAgentId["demo-builder"]?.role).toBe("member");
  });

  it("explicit profiles win over synthesis", () => {
    const explicit = profileForRole("demo-researcher", "intern", {
      departmentId: "agents",
      teamId: "agents",
      reportsToAgentId: "someone-else",
    });
    const state = makeState({ profiles: [explicit] });
    const next = withDemoAgentProfiles(state, ALL_DEMO_IDS);
    expect(next.byAgentId["demo-researcher"]).toMatchObject({
      role: "intern",
      departmentId: "agents",
      teamId: "agents",
      reportsToAgentId: "someone-else",
    });
  });

  it("is a no-op for non-demo ids and only synthesizes present ids", () => {
    const state = makeState({ profiles: [] });
    const next = withDemoAgentProfiles(state, ["alice", "demo-lead-revenue", "demo-foo"]);
    expect(Object.keys(next.byAgentId)).toEqual([]);
    const partial = withDemoAgentProfiles(state, ["demo-builder"]);
    expect(Object.keys(partial.byAgentId)).toEqual(["demo-builder"]);
  });

  it("suggestedDemoProfile returns drafts for demo ids and null otherwise", () => {
    expect(suggestedDemoProfile("demo-orchestrator")).toEqual({
      role: "executive",
      teamId: null,
      departmentId: null,
      reportsToAgentId: null,
    });
    expect(suggestedDemoProfile("demo-lead-agents")).toEqual({
      role: "manager",
      teamId: "agents",
      departmentId: "agents",
      reportsToAgentId: "demo-orchestrator",
    });
    expect(suggestedDemoProfile("demo-researcher")).toEqual({
      role: "member",
      teamId: "strategy",
      departmentId: "strategy",
      reportsToAgentId: "demo-lead-strategy",
    });
    expect(suggestedDemoProfile("demo-builder")).toEqual({
      role: "member",
      teamId: "experience",
      departmentId: "experience",
      reportsToAgentId: "demo-lead-experience",
    });
    expect(suggestedDemoProfile("alice")).toBeNull();
    expect(suggestedDemoProfile("demo-lead-revenue")).toBeNull();
    expect(suggestedDemoProfile("")).toBeNull();
    expect(suggestedDemoProfile(" demo-builder ")).toMatchObject({ role: "member" });
  });
});