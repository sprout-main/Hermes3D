import { describe, expect, it } from "vitest";

import { buildSpawnOrder, canLeadSpawn } from "@/lib/office/departmentSpawn";
import type { DepartmentId } from "@/lib/office/departments";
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
});