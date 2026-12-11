import { describe, expect, it } from "vitest";

import {
  DEFAULT_OFFICE_TEAMS,
  agentTeam,
  hierarchyFlagsForRole,
  normalizeOfficeHierarchyState,
  profileForRole,
  teamMembers,
  type OfficeHierarchyRole,
} from "@/lib/office/hierarchy";
import {
  defaultStudioSettings,
  mergeStudioSettings,
  normalizeStudioSettings,
  resolveOfficeHierarchy,
  sanitizeStudioSettings,
  type StudioSettingsPatch,
} from "@/lib/studio/settings";

const asRole = (value: string): OfficeHierarchyRole => value as OfficeHierarchyRole;

const ALL_FALSE = {
  canDelegate: false,
  canReview: false,
  canApprove: false,
  canCallMeetings: false,
};
const ALL_TRUE = {
  canDelegate: true,
  canReview: true,
  canApprove: true,
  canCallMeetings: true,
};
const NO_APPROVE = {
  canDelegate: true,
  canReview: true,
  canApprove: false,
  canCallMeetings: true,
};

describe("hierarchyFlagsForRole", () => {
  it.each([
    ["owner", ALL_TRUE],
    ["executive", ALL_TRUE],
    ["manager", NO_APPROVE],
    ["lead", NO_APPROVE],
    ["member", ALL_FALSE],
    ["contractor", ALL_FALSE],
    ["intern", ALL_FALSE],
  ] as const)("derives flags for %s", (role, expected) => {
    expect(hierarchyFlagsForRole(role)).toEqual(expected);
  });

  it("falls back to member flags for an unknown role", () => {
    expect(hierarchyFlagsForRole(asRole("superadmin"))).toEqual(ALL_FALSE);
  });
});

describe("profileForRole", () => {
  it("applies role flags and null defaults", () => {
    expect(profileForRole(" agent-1 ", "lead")).toEqual({
      agentId: "agent-1",
      role: "lead",
      reportsToAgentId: null,
      teamId: null,
      departmentId: null,
      ...NO_APPROVE,
    });
  });

  it("applies trimmed overrides but never trusts override flags", () => {
    expect(
      profileForRole("agent-2", "member", {
        reportsToAgentId: " agent-1 ",
        teamId: " architecture ",
        departmentId: "architecture",
        canApprove: true,
        canDelegate: true,
      }),
    ).toEqual({
      agentId: "agent-2",
      role: "member",
      reportsToAgentId: "agent-1",
      teamId: "architecture",
      departmentId: "architecture",
      ...ALL_FALSE,
    });
  });

  it("downgrades an invalid role to member", () => {
    const profile = profileForRole("agent-3", asRole("boss"));
    expect(profile.role).toBe("member");
    expect(profile).toMatchObject(ALL_FALSE);
  });
});

describe("DEFAULT_OFFICE_TEAMS", () => {
  it("mirrors the five TEAM_PLAN departments with empty members", () => {
    expect(DEFAULT_OFFICE_TEAMS).toHaveLength(5);
    expect(DEFAULT_OFFICE_TEAMS.map((team) => team.id)).toEqual([
      "strategy",
      "architecture",
      "agents",
      "experience",
      "verification",
    ]);
    for (const team of DEFAULT_OFFICE_TEAMS) {
      expect(team.name).toBe(team.id);
      expect(team.departmentId).toBe(team.id);
      expect(team.memberAgentIds).toEqual([]);
      expect(team.leadAgentId).toBeNull();
      expect(team.managerAgentId).toBeNull();
    }
  });
});

describe("normalizeOfficeHierarchyState", () => {
  it.each([undefined, null, "garbage", 42, [], true])(
    "seeds default teams for garbage input %s",
    (input) => {
      const state = normalizeOfficeHierarchyState(input);
      expect(state.byAgentId).toEqual({});
      expect(state.teams.map((team) => team.id)).toEqual(
        DEFAULT_OFFICE_TEAMS.map((team) => team.id),
      );
      expect(state.updatedAt).toBeUndefined();
    },
  );

  it("seeds default teams when teams are missing or empty", () => {
    expect(normalizeOfficeHierarchyState({ byAgentId: {} }).teams).toHaveLength(5);
    expect(
      normalizeOfficeHierarchyState({ byAgentId: {}, teams: [] }).teams,
    ).toHaveLength(5);
    expect(
      normalizeOfficeHierarchyState({ byAgentId: {}, teams: "nope" }).teams,
    ).toHaveLength(5);
  });

  it("returns clones so mutating the result cannot corrupt the defaults", () => {
    const state = normalizeOfficeHierarchyState(undefined);
    state.teams[0]?.memberAgentIds.push("intruder");
    state.teams.pop();
    expect(DEFAULT_OFFICE_TEAMS).toHaveLength(5);
    expect(DEFAULT_OFFICE_TEAMS[0]?.memberAgentIds).toEqual([]);
    expect(normalizeOfficeHierarchyState(undefined).teams).toHaveLength(5);
  });

  it("keeps only custom teams when present and derives members solely from profiles (input a1 ignored)", () => {
    const state = normalizeOfficeHierarchyState({
      byAgentId: {},
      teams: [{ id: "platform", name: "Platform", memberAgentIds: ["a1"] }],
    });
    expect(state.teams).toEqual([
      {
        id: "platform",
        name: "Platform",
        leadAgentId: null,
        managerAgentId: null,
        memberAgentIds: [],
        departmentId: null,
      },
    ]);
  });

  it("dedupes team ids (first wins), ignores input memberAgentIds (derived), dropping id-less teams", () => {
    const state = normalizeOfficeHierarchyState({
      byAgentId: {},
      teams: [
        {
          id: " qa ",
          name: " QA ",
          memberAgentIds: [" a1 ", "a1", "", 7],
          departmentId: " verification ",
        },
        { id: "qa", name: "Duplicate", memberAgentIds: ["a2"] },
        { name: "no id" },
        "garbage",
      ],
    });
    expect(state.teams).toHaveLength(1);
    expect(state.teams[0]).toMatchObject({
      id: "qa",
      name: "QA",
      memberAgentIds: [],
      departmentId: "verification",
    });
  });

  it("preserves valid profiles, recomputes flags, and downgrades invalid roles", () => {
    const state = normalizeOfficeHierarchyState({
      updatedAt: " 2026-12-11T00:00:00.000Z ",
      byAgentId: {
        lead1: {
          agentId: " lead1 ",
          role: "lead",
          reportsToAgentId: " exec1 ",
          teamId: "architecture",
          departmentId: "architecture",
          canApprove: true,
        },
        member1: {
          agentId: "member1",
          role: "overlord",
          canDelegate: true,
          canCallMeetings: true,
        },
        broken: "not-a-profile",
        "": { agentId: "", role: "owner" },
      },
      teams: [{ id: "architecture", name: "architecture", memberAgentIds: [] }],
    });

    expect(state.updatedAt).toBe("2026-12-11T00:00:00.000Z");
    expect(state.byAgentId.lead1).toEqual({
      agentId: "lead1",
      role: "lead",
      reportsToAgentId: "exec1",
      teamId: "architecture",
      departmentId: "architecture",
      ...NO_APPROVE,
    });
    expect(state.byAgentId.member1).toEqual({
      agentId: "member1",
      role: "member",
      reportsToAgentId: null,
      teamId: null,
      departmentId: null,
      ...ALL_FALSE,
    });
    expect(state.byAgentId.broken).toBeUndefined();
    expect(Object.keys(state.byAgentId)).toHaveLength(2);
  });

  it("falls back to the record key when a profile omits agentId", () => {
    const state = normalizeOfficeHierarchyState({
      byAgentId: { keyed: { role: "owner" } },
      teams: [],
    });
    expect(state.byAgentId.keyed).toMatchObject({
      agentId: "keyed",
      role: "owner",
      ...ALL_TRUE,
    });
  });

  it("drops a non-string updatedAt", () => {
    const state = normalizeOfficeHierarchyState({
      byAgentId: {},
      teams: [],
      updatedAt: 123,
    });
    expect(state.updatedAt).toBeUndefined();
  });
});

describe("normalizeOfficeHierarchyState caps and derivation (CR2-11/12)", () => {
  it("derives memberAgentIds solely from profiles, preserves lead/manager, allows dangling reportsTo", () => {
    const state = normalizeOfficeHierarchyState({
      byAgentId: {
        a: { agentId: "a", role: "member", teamId: "t1", reportsToAgentId: "unknown-agent" },
        b: { agentId: "b", role: "lead", teamId: "t1" },
        c: { agentId: "c", role: "member", teamId: "t2" },
      },
      teams: [
        { id: "t1", name: "T1", leadAgentId: "lead-x", managerAgentId: "mgr-y", memberAgentIds: ["ghost", "c"] },
        { id: "t2", name: "T2", memberAgentIds: ["a"] },
      ],
    });
    expect(state.teams[0]?.memberAgentIds).toEqual(["a", "b"]);
    expect(state.teams[1]?.memberAgentIds).toEqual(["c"]);
    expect(state.teams[0]).toMatchObject({ leadAgentId: "lead-x", managerAgentId: "mgr-y" });
    expect(state.byAgentId.a?.reportsToAgentId).toBe("unknown-agent");
  });

  it("nulls reportsTo on self-reference and cycles, keeps a chain into a cycle", () => {
    const state = normalizeOfficeHierarchyState({
      byAgentId: {
        self: { agentId: "self", role: "member", reportsToAgentId: "self" },
        a: { agentId: "a", role: "member", reportsToAgentId: "b" },
        b: { agentId: "b", role: "member", reportsToAgentId: "c" },
        c: { agentId: "c", role: "member", reportsToAgentId: "a" },
        d: { agentId: "d", role: "member", reportsToAgentId: "a" },
      },
      teams: [{ id: "t1", name: "T1" }],
    });
    expect(state.byAgentId.self?.reportsToAgentId).toBeNull();
    expect(state.byAgentId.a?.reportsToAgentId).toBeNull();
    expect(state.byAgentId.b?.reportsToAgentId).toBeNull();
    expect(state.byAgentId.c?.reportsToAgentId).toBeNull();
    expect(state.byAgentId.d?.reportsToAgentId).toBe("a");
  });

  it("drop-entry string caps (128): over-cap team id/name and profile agentId drop entries, over-cap reportsTo/teamId null fields", () => {
    const longId = "x".repeat(129);
    const exactId = "y".repeat(128);
    const state = normalizeOfficeHierarchyState({
      byAgentId: {
        [longId]: { agentId: longId, role: "member" },
        [exactId]: { agentId: exactId, role: "member", teamId: exactId, reportsToAgentId: longId },
      },
      teams: [
        { id: longId, name: "long" },
        { id: "bad-name", name: longId },
        { id: exactId, name: "ok" },
      ],
    });
    expect(state.teams.map((t) => t.id)).toEqual([exactId]);
    expect(Object.keys(state.byAgentId)).toEqual([exactId]);
    expect(state.byAgentId[exactId]?.teamId).toBe(exactId);
    expect(state.byAgentId[exactId]?.reportsToAgentId).toBeNull();
    expect(state.teams[0]?.memberAgentIds).toEqual([exactId]);
  });

  it("caps at 500 profiles and 100 teams (drop-entry beyond cap)", () => {
    const byAgentId: Record<string, unknown> = {};
    for (let i = 0; i < 505; i += 1) {
      const id = "a" + i;
      byAgentId[id] = { agentId: id, role: "member", teamId: "agents" };
    }
    const teams = Array.from({ length: 105 }, (_, i) => ({ id: "t" + i, name: "T" + i }));
    const cappedProfiles = normalizeOfficeHierarchyState({ byAgentId, teams: [] });
    expect(Object.keys(cappedProfiles.byAgentId)).toHaveLength(500);
    expect(cappedProfiles.teams.find((t) => t.id === "agents")?.memberAgentIds).toHaveLength(500);
    const cappedTeams = normalizeOfficeHierarchyState({ byAgentId: {}, teams });
    expect(cappedTeams.teams).toHaveLength(100);
  });
});
describe("agentTeam / teamMembers", () => {
  const state = normalizeOfficeHierarchyState({
    byAgentId: {
      viaProfile: {
        agentId: "viaProfile",
        role: "member",
        teamId: "architecture",
      },
      ghostTeam: {
        agentId: "ghostTeam",
        role: "member",
        teamId: "does-not-exist",
      },
    },
    teams: [
      {
        id: "architecture",
        name: "architecture",
        memberAgentIds: ["listed", "viaProfile"],
      },
      { id: "verification", name: "verification", memberAgentIds: ["listed"] },
    ],
  });

  it("ignores agents only in input memberAgentIds (members derived solely from profiles)", () => {
    expect(agentTeam(state, "listed")).toBeNull();
  });

  it("finds a team by profile teamId", () => {
    expect(agentTeam(state, "viaProfile")?.id).toBe("architecture");
  });

  it("returns null for unknown agents and dangling profile teams (teamId nulled)", () => {
    expect(state.byAgentId.ghostTeam?.teamId).toBeNull();
    expect(agentTeam(state, "nobody")).toBeNull();
    expect(agentTeam(state, "ghostTeam")).toBeNull();
    expect(agentTeam(state, "  ")).toBeNull();
  });

  it("lists only profile-derived members (input lists ignored)", () => {
    expect(teamMembers(state, "architecture")).toEqual(["viaProfile"]);
    expect(teamMembers(state, "verification")).toEqual([]);
    expect(teamMembers(state, "unknown-team")).toEqual([]);
  });

  it("derives members from profiles when the team list is empty", () => {
    const seeded = normalizeOfficeHierarchyState({
      byAgentId: {
        a1: { agentId: "a1", role: "lead", teamId: "agents" },
      },
      teams: [],
    });
    expect(seeded.teams).toHaveLength(5);
    expect(teamMembers(seeded, "agents")).toEqual(["a1"]);
    expect(agentTeam(seeded, "a1")?.id).toBe("agents");
  });
});

describe("studio settings hierarchy seam", () => {
  it("seeds hierarchy in default settings", () => {
    const settings = defaultStudioSettings();
    expect(settings.hierarchy?.byAgentId).toEqual({});
    expect(settings.hierarchy?.teams.map((team) => team.id)).toEqual([
      "strategy",
      "architecture",
      "agents",
      "experience",
      "verification",
    ]);
  });

  it("loads old settings without hierarchy and preserves existing fields", () => {
    const normalized = normalizeStudioSettings({
      gateway: {
        url: "http://localhost:9119",
        token: "agent-token",
        adapterType: "hermes-agent",
        profiles: {
          "hermes-agent": { url: "http://localhost:9119", token: "agent-token" },
          hermes: { url: "ws://localhost:18789", token: "hermes-token" },
        },
      },
    });
    expect(normalized.gateway?.adapterType).toBe("hermes-agent");
    expect(normalized.gateway?.profiles?.["hermes-agent"]).toEqual({
      url: "http://localhost:9119",
      token: "agent-token",
    });
    expect(normalized.hierarchy?.teams).toHaveLength(5);
    expect(normalized.hierarchy?.byAgentId).toEqual({});
  });

  it("normalizes hierarchy on load, downgrading bad roles and recomputing flags", () => {
    const normalized = normalizeStudioSettings({
      hierarchy: {
        byAgentId: {
          a1: { agentId: "a1", role: "manager", canApprove: true },
          a2: { agentId: "a2", role: "root" },
        },
        teams: [
          { id: "agents", name: "agents", memberAgentIds: ["a1", "a1"] },
          { id: "agents", name: "duplicate" },
        ],
      },
    });
    expect(normalized.hierarchy?.byAgentId.a1).toMatchObject({
      role: "manager",
      ...NO_APPROVE,
    });
    expect(normalized.hierarchy?.byAgentId.a2).toMatchObject({
      role: "member",
      ...ALL_FALSE,
    });
    expect(normalized.hierarchy?.teams).toHaveLength(1);
    // a1 has no profile teamId, so derived memberAgentIds is empty (input list ignored).
    expect(normalized.hierarchy?.teams[0]?.memberAgentIds).toEqual([]);
  });

  it("merge replaces hierarchy with a normalized copy and preserves it when unpatched", () => {
    const current = normalizeStudioSettings({
      hierarchy: {
        byAgentId: { keep: { agentId: "keep", role: "lead", teamId: "agents" } },
        teams: [],
      },
    });

    const preserved = mergeStudioSettings(current, {});
    expect(preserved.hierarchy?.byAgentId.keep).toMatchObject({ role: "lead" });
    expect(preserved.hierarchy?.teams).toHaveLength(5);

    const patch = {
      hierarchy: {
        byAgentId: { next: { agentId: "next", role: "owner" } },
        teams: [{ id: "custom", memberAgentIds: ["next"] }],
      },
    } as unknown as StudioSettingsPatch;
    const replaced = mergeStudioSettings(current, patch);
    expect(replaced.hierarchy?.byAgentId.keep).toBeUndefined();
    expect(replaced.hierarchy?.byAgentId.next).toMatchObject({
      role: "owner",
      ...ALL_TRUE,
    });
    expect(replaced.hierarchy?.teams.map((team) => team.id)).toEqual(["custom"]);
  });

  it("merge resets hierarchy to seeded defaults when patched to null", () => {
    const current = normalizeStudioSettings({
      hierarchy: {
        byAgentId: { a1: { agentId: "a1", role: "owner" } },
        teams: [{ id: "custom", memberAgentIds: [] }],
      },
    });
    const reset = mergeStudioSettings(current, { hierarchy: null });
    expect(reset.hierarchy?.byAgentId).toEqual({});
    expect(reset.hierarchy?.teams).toHaveLength(5);
  });

  it("survives a JSON persistence round-trip unchanged", () => {
    const merged = mergeStudioSettings(defaultStudioSettings(), {
      hierarchy: normalizeOfficeHierarchyState({
        byAgentId: {
          a1: profileForRole("a1", "lead", { teamId: "experience" }),
        },
        teams: DEFAULT_OFFICE_TEAMS,
        updatedAt: "2026-12-11T00:00:00.000Z",
      }),
    });
    const reloaded = normalizeStudioSettings(
      JSON.parse(JSON.stringify(merged)) as unknown,
    );
    expect(reloaded.hierarchy).toEqual(merged.hierarchy);
    expect(reloaded.gateway).toBeNull();
  });

  it("sanitize carries a normalized hierarchy copy, and the resolver seeds missing state", () => {
    const settings = defaultStudioSettings();
    const sanitized = sanitizeStudioSettings(settings);
    expect(sanitized.hierarchy).toEqual(settings.hierarchy);
    expect(sanitized.hierarchy).not.toBe(settings.hierarchy);

    const legacy = { ...settings, hierarchy: undefined };
    expect(resolveOfficeHierarchy(legacy).teams).toHaveLength(5);
    expect(resolveOfficeHierarchy(legacy).byAgentId).toEqual({});
  });
});
