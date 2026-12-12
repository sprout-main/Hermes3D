import { describe, expect, it } from "vitest";

import { buildSpawnOrder } from "@/lib/office/departmentSpawn";
import { resolveMemberGuidelines } from "@/lib/office/departments";
import {
  DEFAULT_OFFICE_TEAMS,
  profileForRole,
  type OfficeHierarchyState,
  type OfficeTeam,
} from "@/lib/office/hierarchy";

const makeState = (): OfficeHierarchyState => {
  const profiles = [
    profileForRole("demo-lead-verification", "manager", {
      departmentId: "verification",
    }),
    profileForRole("m1", "member", {
      departmentId: "verification",
      reportsToAgentId: "demo-lead-verification",
    }),
  ];
  const teams: OfficeTeam[] = DEFAULT_OFFICE_TEAMS.map((team) =>
    team.id === "verification"
      ? {
          ...team,
          leadAgentId: "demo-lead-verification",
          memberAgentIds: [...team.memberAgentIds],
        }
      : { ...team, memberAgentIds: [...team.memberAgentIds] },
  );
  return {
    byAgentId: Object.fromEntries(profiles.map((p) => [p.agentId, p])),
    teams,
  };
};

const MEMBER_RULES = [
  "1.1 Department charter (Verification): QA gate and compliance",
  "1.2 Work only on the assigned scope and owned paths.",
  "1.3 Report exact metrics (counts and test results).",
  "1.4 Request review from your lead before claiming done.",
];

describe("department guidelines (firm-level verification seed)", () => {
  it("returns numbered charter + lead rules with canDelegate true for the verification manager", () => {
    const guidelines = resolveMemberGuidelines(makeState(), "demo-lead-verification");
    expect(guidelines).toMatchObject({
      departmentId: "verification",
      leadAgentId: "demo-lead-verification",
      roleClass: "lead",
      canDelegate: true,
    });
    expect(guidelines.rules).toEqual([
      "1.1 Department charter (Verification): QA gate and compliance",
      "1.2 Own outcomes for the department.",
      "1.3 Review member work before it is accepted.",
      "1.4 May issue spawn orders within the department.",
      "1.5 Escalate conflicts to the COO (Orchestrator).",
    ]);
  });

  it("returns numbered charter + member rules with canDelegate false for the verification member", () => {
    const guidelines = resolveMemberGuidelines(makeState(), "m1");
    expect(guidelines).toMatchObject({
      departmentId: "verification",
      leadAgentId: "demo-lead-verification",
      roleClass: "member",
      canDelegate: false,
    });
    expect(guidelines.rules).toEqual(MEMBER_RULES);
  });

  it("buildSpawnOrder returns null for the member caller and a packet for the lead caller", () => {
    const state = makeState();
    expect(buildSpawnOrder(state, "m1", "verification", "Run the firm agent file tests")).toBeNull();
    expect(
      buildSpawnOrder(
        state,
        "demo-lead-verification",
        "verification",
        "  Run the firm agent file tests  ",
      ),
    ).toEqual({
      departmentId: "verification",
      fromLeadId: "demo-lead-verification",
      roleNeeded: "member",
      roleClass: "member",
      title: "Verification Member",
      characteristics: "Run the firm agent file tests",
      taskSummary: "Run the firm agent file tests",
      guidelines: MEMBER_RULES,
      profile: {
        role: "member",
        teamId: "verification",
        departmentId: "verification",
        reportsToAgentId: "demo-lead-verification",
      },
    });
  });
});
