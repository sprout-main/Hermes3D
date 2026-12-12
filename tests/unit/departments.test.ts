import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  COO_OFFICE,
  OFFICE_DEPARTMENTS,
  OFFICE_DEPARTMENT_BY_ID,
  departmentForAgent,
  departmentRoleClassForRole,
  departmentRoster,
  isDepartmentId,
  resolveMemberGuidelines,
  suggestedDemoProfile,
  suggestedFirmProfile,
  withDemoAgentProfiles,
  withDemoDepartmentLeadProfiles,
} from "@/lib/office/departments";
import {
  DEFAULT_OFFICE_TEAMS,
  profileForRole,
  type OfficeHierarchyState,
  type OfficeTeam,
} from "@/lib/office/hierarchy";
import {
  COO_OFFICE_ROOM_RECT,
  DEPARTMENT_ROOM_RECTS,
  OFFICE_DEPARTMENT_DESKS,
  OFFICE_DEPARTMENT_DESK_IDS,
  OFFICE_DEPARTMENT_DESK_ID_LIST,
  ensureOfficeCooOffice,
  ensureOfficeDepartmentAreas,
  ensureOfficeDepartmentRooms,
  ensureOfficeUniformRooms,
  ensureOfficeVerificationLeadDesk,
  materializeDefaults,
} from "@/features/retro-office/core/furnitureDefaults";
import {
  getItemBounds,
  ITEM_FOOTPRINT,
} from "@/features/retro-office/core/geometry";
import type { FurnitureItem } from "@/features/retro-office/core/types";
import {
  astar,
  buildNavGrid,
  getDeskLocations,
  ROAM_POINTS,
} from "@/features/retro-office/core/navigation";
import {
  CANVAS_H,
  CANVAS_W,
  DEPARTMENT_AREAS_MIGRATION_KEY,
  DEPARTMENT_ROOMS_MIGRATION_KEY,
  DEPARTMENT_UNIFORM_ROOMS_MIGRATION_KEY,
} from "@/features/retro-office/core/constants";
import {
  CITY_PATH_ZONE,
  LOCAL_OFFICE_CANVAS_HEIGHT,
  LOCAL_OFFICE_CANVAS_WIDTH,
  LOCAL_OFFICE_ZONE,
  REMOTE_OFFICE_ZONE,
} from "@/features/retro-office/core/district";
import {
  hasDepartmentAreasMigrationApplied,
  hasDepartmentRoomsMigrationApplied,
  hasUniformRoomsMigrationApplied,
  markDepartmentAreasMigrationApplied,
  markDepartmentRoomsMigrationApplied,
  markUniformRoomsMigrationApplied,
} from "@/features/retro-office/core/persistence";
import { createStarterOfficeMap } from "@/lib/office/schema";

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
        roomId: "room-verification",
        leadDeskId: "dept-verification-lead-desk",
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
    expect(guidelines.rules.join("\n")).toContain("Escalate conflicts to the COO (Orchestrator)");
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

describe("firm roster synthesis (sanitized firm ids)", () => {
  const FIRM_EXPECTED: Array<[string, string, string, string]> = [
    ["strategy-product-manager", "manager", "strategy", "build"],
    ["architecture-architect", "manager", "architecture", "build"],
    ["agents-agent-architect", "manager", "agents", "build"],
    ["experience-experience-lead", "manager", "experience", "build"],
    ["verification-qa-lead", "manager", "verification", "build"],
    ["strategy-roadmap-analyst", "member", "strategy", "strategy-product-manager"],
    ["architecture-platform-engineer", "member", "architecture", "architecture-architect"],
    ["agents-gateway-engineer", "member", "agents", "agents-agent-architect"],
    ["experience-threejs-engineer", "member", "experience", "experience-experience-lead"],
    ["experience-pixel-office-engineer", "member", "experience", "experience-experience-lead"],
    ["verification-code-reviewer", "member", "verification", "verification-qa-lead"],
    ["verification-test-engineer", "member", "verification", "verification-qa-lead"],
  ];

  it("synthesizes profiles for all 12 firm ids and fills empty department team leads", () => {
    const state = makeState({ profiles: [] });
    const ids = FIRM_EXPECTED.map(([agentId]) => agentId);
    const next = withDemoAgentProfiles(state, ids);
    expect(Object.keys(state.byAgentId)).toEqual([]);
    for (const [agentId, role, departmentId, reportsToAgentId] of FIRM_EXPECTED) {
      expect(next.byAgentId[agentId], agentId).toMatchObject({
        agentId,
        role,
        teamId: departmentId,
        departmentId,
        reportsToAgentId,
      });
    }
    for (const [leadId, , departmentId] of FIRM_EXPECTED.slice(0, 5)) {
      expect(
        next.teams.find((t) => t.id === departmentId)?.leadAgentId,
        departmentId,
      ).toBe(leadId);
    }
  });

  it("suggestedDemoProfile delegates to the firm map; suggestedFirmProfile is firm-only", () => {
    expect(suggestedFirmProfile("agents-gateway-engineer")).toEqual({
      role: "member",
      teamId: "agents",
      departmentId: "agents",
      reportsToAgentId: "agents-agent-architect",
    });
    expect(suggestedDemoProfile("verification-qa-lead")).toEqual({
      role: "manager",
      teamId: "verification",
      departmentId: "verification",
      reportsToAgentId: "build",
    });
    expect(suggestedDemoProfile("demo-lead-agents")).toMatchObject({
      role: "manager",
      departmentId: "agents",
    });
    expect(suggestedFirmProfile("demo-lead-agents")).toBeNull();
    expect(suggestedFirmProfile("alice")).toBeNull();
    expect(suggestedDemoProfile("alice")).toBeNull();
    expect(suggestedFirmProfile("build")).toBeNull();
  });

  it("explicit firm profiles always win and team lead fill still applies", () => {
    const state = makeState({
      profiles: [
        profileForRole("strategy-product-manager", "lead", {
          departmentId: "strategy",
          teamId: "strategy",
          reportsToAgentId: "owner-1",
        }),
        profileForRole("experience-threejs-engineer", "intern", {
          departmentId: "experience",
          teamId: "experience",
          reportsToAgentId: "someone-else",
        }),
      ],
    });
    const next = withDemoAgentProfiles(state, [
      "strategy-product-manager",
      "experience-threejs-engineer",
      "experience-experience-lead",
    ]);
    expect(next.byAgentId["strategy-product-manager"]).toMatchObject({
      role: "lead",
      reportsToAgentId: "owner-1",
    });
    expect(next.byAgentId["experience-threejs-engineer"]).toMatchObject({
      role: "intern",
      reportsToAgentId: "someone-else",
    });
    expect(next.byAgentId["experience-experience-lead"]).toMatchObject({
      role: "manager",
      reportsToAgentId: "build",
    });
    expect(next.teams.find((t) => t.id === "strategy")?.leadAgentId).toBe(
      "strategy-product-manager",
    );
    expect(next.teams.find((t) => t.id === "experience")?.leadAgentId).toBe(
      "experience-experience-lead",
    );
  });

  it("does not synthesize for non-firm ids (including build itself)", () => {
    const state = makeState({ profiles: [] });
    const next = withDemoAgentProfiles(state, [
      "alice",
      "build",
      "strategy-unknown",
      "demo-lead-revenue",
    ]);
    expect(Object.keys(next.byAgentId)).toEqual([]);
    expect(
      next.teams.every((t) => t.leadAgentId === null || t.leadAgentId === undefined),
    ).toBe(true);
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
    expect(CANVAS_W).toBe(3600);
    expect(CANVAS_H).toBe(1800);
    expect(OFFICE_DEPARTMENT_DESKS).toHaveLength(20);
    for (const desk of OFFICE_DEPARTMENT_DESKS) {
      expect(desk.x).toBeGreaterThanOrEqual(0);
      expect(desk.y).toBeGreaterThanOrEqual(0);
      expect(desk.x + deskW).toBeLessThanOrEqual(CANVAS_W);
      expect(desk.y + deskH).toBeLessThanOrEqual(CANVAS_H);
    }
    // Uniform rooms (migration v3): every department desk sits in the
    // east-quarter rooms (x>=1820); the lowest desk bottom is the south
    // row member row 2 at y590+55=645, clearing the south wall inner
    // edge of the 720-high LOCAL slab.
    for (const desk of OFFICE_DEPARTMENT_DESKS) {
      expect(desk.x, desk._uid).toBeGreaterThanOrEqual(1844);
      expect(desk.y + deskH, desk._uid).toBeLessThanOrEqual(680);
    }
    expect(
      OFFICE_DEPARTMENT_DESKS.find((d) => d._uid === "dept-architecture-desk-3"),
    ).toMatchObject({ x: 1844, y: 590 });
    expect(
      OFFICE_DEPARTMENT_DESKS.find((d) => d._uid === "dept-architecture-desk-4"),
    ).toMatchObject({ x: 1986, y: 590 });
  });

  it("keeps department desks inside LOCAL_OFFICE bounds and snapshot width covering defaults (CR5-01)", () => {
    const [deskW, deskH] = ITEM_FOOTPRINT.desk_cubicle ?? [100, 55];
    // Local floor/camera/snapshot all derive from LOCAL_OFFICE_CANVAS_WIDTH
    // (RetroOffice3D snapshot writer + remote projection source width), so
    // it must track the full canvas width or east-wing desks fall outside
    // the local office in default (remote-off) mode.
    expect(LOCAL_OFFICE_CANVAS_WIDTH).toBe(CANVAS_W);
    expect(LOCAL_OFFICE_ZONE.maxX).toBe(LOCAL_OFFICE_CANVAS_WIDTH);
    expect(LOCAL_OFFICE_ZONE.maxY).toBe(LOCAL_OFFICE_CANVAS_HEIGHT);
    for (const desk of OFFICE_DEPARTMENT_DESKS) {
      expect(desk.x).toBeGreaterThanOrEqual(LOCAL_OFFICE_ZONE.minX);
      expect(desk.y).toBeGreaterThanOrEqual(LOCAL_OFFICE_ZONE.minY);
      expect(desk.x + deskW).toBeLessThanOrEqual(LOCAL_OFFICE_ZONE.maxX);
      expect(desk.y + deskH).toBeLessThanOrEqual(LOCAL_OFFICE_ZONE.maxY);
    }
    // Snapshot width (LOCAL_OFFICE_CANVAS_WIDTH) covers every default
    // item's right edge; every item except the pre-existing wall-mounted
    // kanban board (intentionally at y<0 north of the slab) also fits the
    // local y-range.
    for (const item of materializeDefaults("office")) {
      const bounds = getItemBounds(item);
      expect(bounds.x + bounds.w).toBeLessThanOrEqual(
        LOCAL_OFFICE_CANVAS_WIDTH,
      );
      expect(bounds.y + bounds.h).toBeLessThanOrEqual(
        LOCAL_OFFICE_CANVAS_HEIGHT,
      );
      if (item.type !== "kanban_board") {
        expect(bounds.y).toBeGreaterThanOrEqual(0);
      }
    }
    // Zone audit after widening: city path sits south of the local office,
    // remote zone spans the widened width and stays inside CANVAS_H.
    expect(CITY_PATH_ZONE.minY).toBeGreaterThan(LOCAL_OFFICE_CANVAS_HEIGHT);
    expect(REMOTE_OFFICE_ZONE.maxX).toBe(LOCAL_OFFICE_CANVAS_WIDTH);
    expect(REMOTE_OFFICE_ZONE.maxY).toBeLessThanOrEqual(CANVAS_H);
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

  it("relocates untouched v1 agents/architecture desks to the east wing (CR5-02)", () => {
    expect(DEPARTMENT_AREAS_MIGRATION_KEY).toBe(
      "hermes-office-department-areas-migration-v2",
    );
    // v1 default coords (pre-Sprint-5): untouched persisted desks.
    const v1Desks: FurnitureItem[] = [
      { _uid: "dept-agents-desk-1", id: "dept-agents-desk-1", type: "desk_cubicle", x: 560, y: 165 },
      { _uid: "dept-agents-desk-2", id: "dept-agents-desk-2", type: "desk_cubicle", x: 670, y: 165 },
      { _uid: "dept-agents-desk-3", id: "dept-agents-desk-3", type: "desk_cubicle", x: 560, y: 240 },
      { _uid: "dept-agents-desk-4", id: "dept-agents-desk-4", type: "desk_cubicle", x: 670, y: 240 },
      { _uid: "dept-architecture-desk-1", id: "dept-architecture-desk-1", type: "desk_cubicle", x: 600, y: 620 },
      { _uid: "dept-architecture-desk-2", id: "dept-architecture-desk-2", type: "desk_cubicle", x: 720, y: 620 },
      { _uid: "dept-architecture-desk-3", id: "dept-architecture-desk-3", type: "desk_cubicle", x: 600, y: 690 },
      { _uid: "dept-architecture-desk-4", id: "dept-architecture-desk-4", type: "desk_cubicle", x: 720, y: 690 },
    ];
    const result = ensureOfficeDepartmentAreas(v1Desks);
    expect(result).not.toBe(v1Desks);
    for (const v1 of v1Desks) {
      const current = OFFICE_DEPARTMENT_DESKS.find((d) => d._uid === v1._uid);
      const relocated = result.find((i) => i._uid === v1._uid);
      expect(relocated).toMatchObject({ x: current?.x, y: current?.y });
      expect(relocated?.x).toBeGreaterThanOrEqual(1800);
    }
    // Idempotent: relocated desks are at current coords, never moved again.
    expect(ensureOfficeDepartmentAreas(result)).toBe(result);
  });

  it("leaves user-moved department desks at their coords (CR5-02)", () => {
    const movedAgents: FurnitureItem = {
      _uid: "dept-agents-desk-1",
      id: "dept-agents-desk-1",
      type: "desk_cubicle",
      x: 561,
      y: 165,
    };
    const movedArchitecture: FurnitureItem = {
      _uid: "dept-architecture-desk-1",
      id: "dept-architecture-desk-1",
      type: "desk_cubicle",
      x: 600,
      y: 621,
    };
    const result = ensureOfficeDepartmentAreas([movedAgents, movedArchitecture]);
    expect(result.find((i) => i._uid === "dept-agents-desk-1")).toBe(movedAgents);
    expect(result.find((i) => i._uid === "dept-architecture-desk-1")).toBe(
      movedArchitecture,
    );
  });

  it("skips filling a missing desk whose target is occupied (CR5-02)", () => {
    const blocker: FurnitureItem = {
      _uid: "blocker-1",
      type: "plant",
      x: 2684,
      y: 150,
    };
    const result = ensureOfficeDepartmentAreas([blocker]);
    expect(result[0]).toBe(blocker);
    expect(result.some((i) => i._uid === "dept-agents-desk-1")).toBe(false);
    expect(result.filter((i) => i._uid.startsWith("dept-"))).toHaveLength(19);
  });

  it("relocates under the v2 flag but keeps deletions deleted (phone-booth pattern, CR5-02)", () => {
    const withDesks = ensureOfficeDepartmentAreas([]);
    const layout = withDesks
      .filter((item) => item._uid !== "dept-agents-desk-1")
      .map((item) =>
        item._uid === "dept-agents-desk-2" ? { ...item, x: 670, y: 165 } : item,
      );
    markDepartmentAreasMigrationApplied();
    try {
      const result = ensureOfficeDepartmentAreas(layout);
      expect(result.some((i) => i._uid === "dept-agents-desk-1")).toBe(false);
      // Uniform template: agents desk-2 at origin (2660,40) + (166,110).
      expect(result.find((i) => i._uid === "dept-agents-desk-2")).toMatchObject({
        x: 2826,
        y: 150,
      });
    } finally {
      try {
        localStorage.removeItem(DEPARTMENT_AREAS_MIGRATION_KEY);
      } catch {
        // jsdom storage unavailable; nothing leaked to clean up.
      }
    }
  });

  it("agents/architecture seats are astar-reachable from a roam point (CR5-03)", () => {
    const grid = buildNavGrid(materializeDefaults("office"));
    const origin = ROAM_POINTS[0];
    for (const desk of OFFICE_DEPARTMENT_DESKS.filter(
      (d) =>
        d._uid.startsWith("dept-agents-") ||
        d._uid.startsWith("dept-architecture-"),
    )) {
      // Seat point mirrors getDeskLocations in navigation.ts.
      const seat = { x: desk.x + 40, y: desk.y - 5 };
      const path = astar(origin.x, origin.y, seat.x, seat.y, grid);
      expect(path.length, desk._uid).toBeGreaterThan(0);
    }
  });

  it("west QA lab facility remains in defaults (uniform rooms are east)", () => {
    const defaults = materializeDefaults("office");
    // QA lab facility furniture west of the east quarter is untouched by
    // the uniform-room migration (verification dept room is now east).
    expect(defaults).toContainEqual(
      expect.objectContaining({ type: "qa_terminal", x: 1374, y: 92 }),
    );
    expect(defaults).toContainEqual(
      expect.objectContaining({ type: "test_bench", x: 1372, y: 316 }),
    );
    // Verification member desks now sit in the uniform east room.
    for (const desk of defaults.filter((d) =>
      d._uid.startsWith("dept-verification-desk-"),
    )) {
      expect(desk.x).toBeGreaterThanOrEqual(2684);
    }
  });});
describe("department rooms in furnitureDefaults", () => {
  const buildRoomLayout = () => {
    const base = materializeDefaults("office");
    let layout = ensureOfficeDepartmentAreas(base);
    layout = ensureOfficeUniformRooms(layout);
    // Sprint 6 ensures delegate to the uniform ensure (names kept).
    layout = ensureOfficeDepartmentRooms(layout);
    layout = ensureOfficeVerificationLeadDesk(layout);
    layout = ensureOfficeCooOffice(layout);
    return { base, layout };
  };
  const mustByUid = (layout: FurnitureItem[], uid: string): FurnitureItem => {
    const item = layout.find((entry) => entry._uid === uid);
    if (!item) throw new Error("missing furniture item " + uid);
    return item;
  };
  const boundsInsideRect = (
    rect: { x: number; y: number; w: number; h: number },
    bounds: { x: number; y: number; w: number; h: number },
  ) =>
    bounds.x >= rect.x &&
    bounds.y >= rect.y &&
    bounds.x + bounds.w <= rect.x + rect.w &&
    bounds.y + bounds.h <= rect.y + rect.h;
  const overlaps = (
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number },
  ) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

  it("department metadata carries room and lead desk ids; COO_OFFICE is exact", () => {
    const expected: Record<string, [string, string]> = {
      strategy: ["room-strategy", "dept-strategy-lead-desk"],
      architecture: ["room-architecture", "dept-architecture-lead-desk"],
      agents: ["room-agents", "dept-agents-lead-desk"],
      experience: ["room-experience", "dept-experience-lead-desk"],
      verification: ["room-verification", "dept-verification-lead-desk"],
    };
    for (const dept of OFFICE_DEPARTMENTS) {
      expect([dept.roomId, dept.leadDeskId], dept.id).toEqual(
        expected[dept.id],
      );
      expect(dept.leadDeskId).toBe("dept-" + dept.id + "-lead-desk");
    }
    expect(COO_OFFICE).toEqual({
      id: "coo-office",
      roomId: "coo-office",
      deskId: "coo-office-desk",
      name: "COO (Orchestrator) Office",
    });
    // Uniform 360x280 rects in the east quarter (migration v3).
    expect(DEPARTMENT_ROOM_RECTS.strategy).toEqual({ x: 1820, y: 40, w: 360, h: 280 });
    expect(DEPARTMENT_ROOM_RECTS.experience).toEqual({ x: 2240, y: 40, w: 360, h: 280 });
    expect(DEPARTMENT_ROOM_RECTS.agents).toEqual({ x: 2660, y: 40, w: 360, h: 280 });
    expect(DEPARTMENT_ROOM_RECTS.architecture).toEqual({ x: 1820, y: 400, w: 360, h: 280 });
    expect(DEPARTMENT_ROOM_RECTS.verification).toEqual({ x: 2660, y: 400, w: 360, h: 280 });
    expect(COO_OFFICE_ROOM_RECT).toEqual({ x: 2240, y: 400, w: 360, h: 280 });
  });

  it("uniform template: lead/member desk offsets identical across all 5 departments", () => {
    const { layout } = buildRoomLayout();
    // Template offsets (room origin -> desk origin). Desk-2/4 x is +166
    // (not +164) and the south door gap is +114..+194 (aisle-aligned,
    // not room-centered): with +140/+164 the door tunnel column lands
    // in the desk-4 column for every origin and strict BFS seals the
    // interior (see furnitureDefaults deviation note + BFS test below).
    const expectedOffsets = [
      [24, 20],
      [24, 110],
      [166, 110],
      [24, 190],
      [166, 190],
    ];
    for (const dept of OFFICE_DEPARTMENTS) {
      const rect = DEPARTMENT_ROOM_RECTS[dept.id];
      const ids = [dept.leadDeskId, ...OFFICE_DEPARTMENT_DESK_IDS[dept.id]];
      const offsets = ids.map((id) => {
        const desk = mustByUid(layout, id);
        return [desk.x - rect.x, desk.y - rect.y] as const;
      });
      expect(offsets, dept.id).toEqual(expectedOffsets);
    }
    // COO office: same NW lead offset, wider 130x55 executive cubicle.
    const cooDesk = mustByUid(layout, COO_OFFICE.deskId);
    expect([cooDesk.x - COO_OFFICE_ROOM_RECT.x, cooDesk.y - COO_OFFICE_ROOM_RECT.y]).toEqual([24, 20]);
    expect(cooDesk).toMatchObject({ type: "desk_cubicle", w: 130, h: 55 });
    // Shelf/plant/lamp sit at identical relative spots in every room.
    const accessoryOffsets = (prefix: string) =>
      (["shelf", "plant", "lamp"] as const).map((kind) => {
        const item = mustByUid(layout, prefix + "-" + kind);
        const rect =
          prefix === "coo-office"
            ? COO_OFFICE_ROOM_RECT
            : DEPARTMENT_ROOM_RECTS[
                prefix.replace("room-", "") as keyof typeof DEPARTMENT_ROOM_RECTS
              ];
        return [item.x - rect.x, item.y - rect.y] as const;
      });
    const reference = accessoryOffsets("room-strategy");
    expect(reference).toEqual([
      [302, 110],
      [320, 20],
      [20, 238],
    ]);
    for (const dept of OFFICE_DEPARTMENTS) {
      expect(accessoryOffsets(dept.roomId), dept.id).toEqual(reference);
    }
    expect(accessoryOffsets("coo-office")).toEqual(reference);
  });

  it("each room rect contains its 4 cluster desks and its lead desk", () => {
    const { layout } = buildRoomLayout();
    for (const dept of OFFICE_DEPARTMENTS) {
      const rect = DEPARTMENT_ROOM_RECTS[dept.id];
      for (const deskId of OFFICE_DEPARTMENT_DESK_IDS[dept.id]) {
        const bounds = getItemBounds(mustByUid(layout, deskId));
        expect(boundsInsideRect(rect, bounds), deskId).toBe(true);
      }
      const leadBounds = getItemBounds(mustByUid(layout, dept.leadDeskId));
      expect(boundsInsideRect(rect, leadBounds), dept.leadDeskId).toBe(true);
    }
    const cooDesk = mustByUid(layout, COO_OFFICE.deskId);
    expect(cooDesk.type).toBe("desk_cubicle");
    expect(cooDesk.w).toBe(130);
    expect(boundsInsideRect(COO_OFFICE_ROOM_RECT, getItemBounds(cooDesk))).toBe(true);
    // COO room has no member desks, instead 2 visitor chairs east side.
    expect(
      layout.filter((i) => i._uid.startsWith("coo-office-visitor-chair-")).map((i) => i._uid).sort(),
    ).toEqual(["coo-office-visitor-chair-1", "coo-office-visitor-chair-2"]);
  });

  it("skips a uniform room wall segment overlapping a pre-existing custom item (S7-04)", () => {
    const blocker: FurnitureItem = {
      _uid: "custom-blocker-1",
      id: "custom-blocker-1",
      type: "bookshelf",
      x: 1900,
      y: 40,
      w: 60,
      h: 30,
    };
    const result = ensureOfficeUniformRooms([blocker]);
    expect(result[0]).toBe(blocker);
    // Strategy north wall (x1820,y40,360x8) overlaps the blocker: skipped.
    expect(result.some((i) => i._uid === "room-strategy-wall-1")).toBe(false);
    expect(result.some((i) => i.type === "wall" && i.x === 1820 && i.y === 40 && i.w === 360)).toBe(false);
    // Other strategy walls and other rooms' walls are still added.
    expect(result.some((i) => i._uid === "room-strategy-wall-2")).toBe(true);
    expect(result.some((i) => i._uid === "room-agents-wall-1")).toBe(true);
    expect(result.some((i) => i._uid === "room-agents-door")).toBe(true);
    // No added wall overlaps the pre-existing custom item.
    const blockerBounds = getItemBounds(blocker);
    for (const item of result) {
      if (item.type !== "wall" || item._uid === "custom-blocker-1") continue;
      expect(overlaps(getItemBounds(item), blockerBounds), item._uid).toBe(false);
    }
  });

  it("skips a uniform room door in a blocked doorway but adds its walls (S7-09)", () => {
    // Strategy door slab: room x1820 + 134, south wall y40+280-8=312,
    // 40x8. This blocker covers the slab but neither south wall
    // segment (west ends x1934, east starts x2014).
    const blocker: FurnitureItem = {
      _uid: "custom-door-blocker",
      id: "custom-door-blocker",
      type: "bookshelf",
      x: 1950,
      y: 310,
      w: 50,
      h: 30,
    };
    const result = ensureOfficeUniformRooms([blocker]);
    expect(result[0]).toBe(blocker);
    expect(result.some((i) => i._uid === "room-strategy-door")).toBe(false);
    // South wall segments either side of the gap are still added.
    expect(result.some((i) => i._uid === "room-strategy-wall-2")).toBe(true);
    expect(result.some((i) => i._uid === "room-strategy-wall-3")).toBe(true);
    // Other rooms' doors are unaffected.
    expect(result.some((i) => i._uid === "room-agents-door")).toBe(true);
  });

  it("skips a uniform room door when an adjacent wall segment is skipped (S7-09)", () => {
    // Blocker overlaps only the strategy south-west wall segment
    // (x1820,y312,114x8), not the door slab (x1954,y312,40x8).
    const blocker: FurnitureItem = {
      _uid: "custom-wall-blocker",
      id: "custom-wall-blocker",
      type: "bookshelf",
      x: 1850,
      y: 310,
      w: 50,
      h: 13,
    };
    const result = ensureOfficeUniformRooms([blocker]);
    expect(result.some((i) => i._uid === "room-strategy-wall-2")).toBe(false);
    expect(result.some((i) => i._uid === "room-strategy-door")).toBe(false);
    expect(result.some((i) => i._uid === "room-strategy-wall-3")).toBe(true);
    expect(result.some((i) => i._uid === "room-agents-door")).toBe(true);
  });

  it("builds walled rooms with doors, keeps new items in LOCAL bounds, lead desks overlap nothing pre-existing", () => {
    const { base, layout } = buildRoomLayout();
    for (const dept of OFFICE_DEPARTMENTS) {
      const walls = layout.filter(
        (item) =>
          item.type === "wall" &&
          item._uid.startsWith(dept.roomId + "-wall-"),
      );
      expect(walls.length, dept.id).toBeGreaterThan(0);
      expect(
        layout.some(
          (item) => item._uid === dept.roomId + "-door" && item.type === "door",
        ),
        dept.id,
      ).toBe(true);
      // South door gap +114..+194 (aisle-aligned; see template test).
      const door = mustByUid(layout, dept.roomId + "-door");
      const rect = DEPARTMENT_ROOM_RECTS[dept.id];
      expect(door.x - rect.x, dept.id).toBe(134);
      expect(door.y, dept.id).toBe(rect.y + rect.h - 8);
    }
    expect(
      layout.filter(
        (item) =>
          item.type === "wall" && item._uid.startsWith("coo-office-wall-"),
      ).length,
    ).toBeGreaterThan(0);
    // West QA lab facility remains (qa_terminal/test_bench untouched).
    expect(
      layout.some((i) => i.type === "qa_terminal" && i.x === 1374 && i.y === 92),
    ).toBe(true);

    const baseUids = new Set(base.map((item) => item._uid));
    const added = layout.filter((item) => !baseUids.has(item._uid));
    expect(added.length).toBeGreaterThan(0);
    for (const item of added) {
      const bounds = getItemBounds(item);
      expect(bounds.x, item._uid).toBeGreaterThanOrEqual(LOCAL_OFFICE_ZONE.minX);
      expect(bounds.y, item._uid).toBeGreaterThanOrEqual(LOCAL_OFFICE_ZONE.minY);
      expect(bounds.x + bounds.w, item._uid).toBeLessThanOrEqual(
        LOCAL_OFFICE_ZONE.maxX,
      );
      expect(bounds.y + bounds.h, item._uid).toBeLessThanOrEqual(
        LOCAL_OFFICE_ZONE.maxY,
      );
    }

    const leadIds = [
      ...OFFICE_DEPARTMENTS.map((dept) => dept.leadDeskId),
      COO_OFFICE.deskId,
    ];
    for (const leadId of leadIds) {
      const leadBounds = getItemBounds(mustByUid(layout, leadId));
      for (const existing of base) {
        expect(overlaps(leadBounds, getItemBounds(existing)), leadId).toBe(
          false,
        );
      }
    }
    // Fresh defaults: the uniform ensure removes nothing pre-existing
    // (art room west and QA lab items all survive).
    for (const item of base) {
      expect(layout.some((i) => i._uid === item._uid), item._uid).toBe(true);
    }
    expect(layout.some((i) => i.type === "easel")).toBe(true);
  });

  it("room ensures are idempotent and v3 flag-gated (deletions stay deleted)", () => {
    const { layout } = buildRoomLayout();
    const again = ensureOfficeUniformRooms(
      ensureOfficeCooOffice(
        ensureOfficeVerificationLeadDesk(ensureOfficeDepartmentRooms(layout)),
      ),
    );
    expect(again).toBe(layout);

    const stripped = layout.filter(
      (item) =>
        item._uid !== "dept-agents-lead-desk" &&
        item._uid !== "coo-office-desk" &&
        item._uid !== "room-agents-wall-1",
    );
    markUniformRoomsMigrationApplied();
    try {
      expect(hasUniformRoomsMigrationApplied()).toBe(true);
      expect(ensureOfficeUniformRooms(stripped)).toBe(stripped);
      expect(ensureOfficeDepartmentRooms(stripped)).toBe(stripped);
      expect(ensureOfficeVerificationLeadDesk(stripped)).toBe(stripped);
      expect(ensureOfficeCooOffice(stripped)).toBe(stripped);
      expect(
        stripped.some((item) => item._uid === "dept-agents-lead-desk"),
      ).toBe(false);
    } finally {
      try {
        localStorage.removeItem(DEPARTMENT_UNIFORM_ROOMS_MIGRATION_KEY);
      } catch {
        // jsdom storage unavailable; nothing leaked to clean up.
      }
    }
    expect(hasUniformRoomsMigrationApplied()).toBe(false);
  });

  it("migration v3 signature-relocates previous desks, removes Sprint 6 rooms, keeps user-moved desks", () => {
    expect(DEPARTMENT_UNIFORM_ROOMS_MIGRATION_KEY).toBe(
      "hermes-office-uniform-rooms-migration-v1",
    );
    const desk = (uid: string, x: number, y: number, extra?: Partial<FurnitureItem>): FurnitureItem => ({
      _uid: uid,
      id: uid,
      type: "desk_cubicle",
      x,
      y,
      ...extra,
    });
    const oldLayout: FurnitureItem[] = [
      // Sprint 4 originals / v1 coords.
      desk("dept-strategy-desk-1", 225, 185),
      desk("dept-experience-desk-1", 110, 425),
      desk("dept-agents-desk-1", 560, 165),
      desk("dept-architecture-desk-1", 600, 620),
      // Sprint 5 east coords.
      desk("dept-agents-desk-2", 2060, 165),
      desk("dept-architecture-desk-2", 2070, 590),
      // Sprint 4 verification column coords.
      desk("dept-verification-desk-1", 1420, 150),
      // User-moved (off by one from known coord): must stay put.
      desk("dept-verification-desk-2", 1421, 250),
      // Sprint 6 lead/COO coords.
      desk("dept-strategy-lead-desk", 330, 118),
      desk("dept-experience-lead-desk", 590, 425),
      desk("dept-agents-lead-desk", 2088, 308),
      desk("dept-architecture-lead-desk", 2088, 503),
      desk("dept-verification-lead-desk", 1366, 613),
      desk("coo-office-desk", 883, 213, { w: 130, h: 55 }),
      // Sprint 6 room items (exact seed signatures) to be removed.
      { _uid: "room-strategy-wall-1", id: "room-strategy-wall-1", type: "wall", x: 185, y: 100, w: 295, h: 8 },
      { _uid: "room-verification-shelf", id: "room-verification-shelf", type: "bookshelf", x: 1476, y: 125, w: 50, h: 60 },
      { _uid: "coo-office-wall-1", id: "coo-office-wall-1", type: "wall", x: 875, y: 205, w: 170, h: 8 },
      { _uid: "room-agents-plant", id: "room-agents-plant", type: "plant", x: 2168, y: 133 },
    ];
    const result = ensureOfficeUniformRooms(oldLayout);
    const at = (uid: string) => {
      const item = mustByUid(result, uid);
      return { x: item.x, y: item.y };
    };
    // Relocated to uniform template coords (origin + offset).
    expect(at("dept-strategy-desk-1")).toEqual({ x: 1844, y: 150 });
    expect(at("dept-experience-desk-1")).toEqual({ x: 2264, y: 150 });
    expect(at("dept-agents-desk-1")).toEqual({ x: 2684, y: 150 });
    expect(at("dept-agents-desk-2")).toEqual({ x: 2826, y: 150 });
    expect(at("dept-architecture-desk-1")).toEqual({ x: 1844, y: 510 });
    expect(at("dept-architecture-desk-2")).toEqual({ x: 1986, y: 510 });
    expect(at("dept-verification-desk-1")).toEqual({ x: 2684, y: 510 });
    expect(at("dept-strategy-lead-desk")).toEqual({ x: 1844, y: 60 });
    expect(at("dept-experience-lead-desk")).toEqual({ x: 2264, y: 60 });
    expect(at("dept-agents-lead-desk")).toEqual({ x: 2684, y: 60 });
    expect(at("dept-architecture-lead-desk")).toEqual({ x: 1844, y: 420 });
    expect(at("dept-verification-lead-desk")).toEqual({ x: 2684, y: 420 });
    expect(at("coo-office-desk")).toEqual({ x: 2264, y: 420 });
    expect(mustByUid(result, "coo-office-desk")).toMatchObject({ w: 130, h: 55 });
    // User-moved desk untouched.
    expect(at("dept-verification-desk-2")).toEqual({ x: 1421, y: 250 });
    // Sprint 6 items gone (nothing left at their coords/signature uids
    // except the new uniform items at different coords).
    expect(result.some((i) => i.type === "wall" && i.x === 185 && i.y === 100)).toBe(false);
    expect(result.some((i) => i.type === "wall" && i.x === 875 && i.y === 205)).toBe(false);
    expect(result.some((i) => i.x === 1476 && i.y === 125)).toBe(false);
    expect(result.some((i) => i.type === "plant" && i.x === 2168 && i.y === 133)).toBe(false);
    // Uniform items added (new strategy north wall at the uniform rect).
    expect(
      result.some((i) => i.type === "wall" && i.x === 1820 && i.y === 40),
    ).toBe(true);
    // Idempotent.
    expect(ensureOfficeUniformRooms(result)).toBe(result);
  });

  it("migration v3 removal happens regardless of the old v1 rooms flag", () => {
    const sprint6Wall: FurnitureItem = {
      _uid: "room-strategy-wall-1",
      id: "room-strategy-wall-1",
      type: "wall",
      x: 185,
      y: 100,
      w: 295,
      h: 8,
    };
    markDepartmentRoomsMigrationApplied();
    try {
      expect(hasDepartmentRoomsMigrationApplied()).toBe(true);
      const result = ensureOfficeUniformRooms([sprint6Wall]);
      expect(result.some((i) => i.x === 185 && i.y === 100)).toBe(false);
      expect(result.some((i) => i._uid === "dept-strategy-lead-desk")).toBe(true);
    } finally {
      try {
        localStorage.removeItem(DEPARTMENT_ROOMS_MIGRATION_KEY);
      } catch {
        // jsdom storage unavailable; nothing leaked to clean up.
      }
    }
    expect(hasDepartmentRoomsMigrationApplied()).toBe(false);
  });

  it("all lead/member/COO seats are strict-BFS and astar reachable from ROAM_POINTS[0]", () => {
    const { layout } = buildRoomLayout();
    const grid = buildNavGrid(layout);
    const cols = Math.ceil(CANVAS_W / 25);
    const rows = Math.ceil(CANVAS_H / 25);
    const cellIndex = (c: number, r: number) => r * cols + c;
    // Strict 4-direction flood fill from ROAM_POINTS[0] (Sprint 6 pattern).
    const seen = new Uint8Array(cols * rows);
    const stack: Array<[number, number]> = [
      [Math.floor(ROAM_POINTS[0].x / 25), Math.floor(ROAM_POINTS[0].y / 25)],
    ];
    while (stack.length > 0) {
      const [c, r] = stack.pop() as [number, number];
      const idx = cellIndex(c, r);
      if (seen[idx] || grid[idx]) continue;
      seen[idx] = 1;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nc = c + dc;
        const nr = r + dr;
        if (nc >= 0 && nr >= 0 && nc < cols && nr < rows && !seen[cellIndex(nc, nr)]) {
          stack.push([nc, nr]);
        }
      }
    }
    expect(grid[cellIndex(32, 8)], "ROAM origin cell free").toBe(0);
    // First-free seat cell mirrors astar's findFree endpoint snap.
    const firstFreeCell = (x: number, y: number) => {
      const c0 = Math.floor(x / 25);
      const r0 = Math.floor(y / 25);
      if (!grid[cellIndex(c0, r0)]) return { c: c0, r: r0 };
      for (let dist = 1; dist < 10; dist += 1) {
        for (let ro = -dist; ro <= dist; ro += 1) {
          for (let co = -dist; co <= dist; co += 1) {
            if (Math.abs(ro) !== dist && Math.abs(co) !== dist) continue;
            const c = c0 + co;
            const r = r0 + ro;
            if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
            if (!grid[cellIndex(c, r)]) return { c, r };
          }
        }
      }
      return null;
    };
    const deskItems = layout.filter((i) => i.type === "desk_cubicle");
    const deskSeats = getDeskLocations(layout);
    const seatByUid = new Map(
      deskItems.map((item, index) => [item._uid, deskSeats[index]]),
    );
    const uids = [
      ...OFFICE_DEPARTMENTS.flatMap((dept) => [
        dept.leadDeskId,
        ...OFFICE_DEPARTMENT_DESK_IDS[dept.id],
      ]),
      COO_OFFICE.deskId,
    ];
    expect(uids).toHaveLength(26);
    for (const uid of uids) {
      const seat = seatByUid.get(uid);
      if (!seat) throw new Error("missing seat for " + uid);
      const ff = firstFreeCell(seat.x, seat.y);
      if (!ff) throw new Error("no free cell near seat for " + uid);
      expect(seen[cellIndex(ff.c, ff.r)], uid + " first-free seat cell").toBe(1);
      expect(
        astar(ROAM_POINTS[0].x, ROAM_POINTS[0].y, seat.x, seat.y, grid).length,
        uid + " astar cross-check",
      ).toBeGreaterThan(0);
    }
  });

  it("uniform rooms flag is namespace-scoped: hermes deletions stay deleted, default namespace re-adds", () => {
    const { layout } = buildRoomLayout();
    const stripped = layout.filter(
      (item) => item._uid !== "dept-agents-lead-desk",
    );
    markUniformRoomsMigrationApplied("hermes");
    try {
      expect(hasUniformRoomsMigrationApplied("hermes")).toBe(true);
      expect(hasUniformRoomsMigrationApplied()).toBe(false);
      expect(ensureOfficeUniformRooms(stripped, "hermes")).toBe(stripped);
      expect(
        ensureOfficeUniformRooms(stripped).some(
          (item) => item._uid === "dept-agents-lead-desk",
        ),
      ).toBe(true);
    } finally {
      try {
        localStorage.removeItem(
          DEPARTMENT_UNIFORM_ROOMS_MIGRATION_KEY + ":hermes",
        );
      } catch {
        // jsdom storage unavailable; nothing leaked to clean up.
      }
    }
    expect(hasUniformRoomsMigrationApplied("hermes")).toBe(false);
  });

  it("OfficeScreen seating prefers dept lead desk and COO desk (source guards)", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/features/office/screens/OfficeScreen.tsx"),
      "utf8",
    );
    expect(source).toContain(
      "resolveDepartmentLeadId(hierarchyWithDemoLeads, departmentId)",
    );
    expect(source).toContain("withDemoDepartmentLeadProfiles(");
    expect(source).toContain(
      "OFFICE_DEPARTMENT_BY_ID[departmentId].leadDeskId",
    );
    expect(source).toContain("COO_OFFICE.deskId");
    expect(source).toContain("\"executive\"");
    expect(source).toContain("\"owner\"");
    expect(source).toContain("\"demo-orchestrator\"");
    expect(source).toContain("MAIN_AGENT_ID");
    // S6-07/S6-11: demo synthesis feeds department resolution, and
    // lead/COO preference uids are checked against the known desk
    // universe before assignment (fallback = free cluster desk).
    expect(source).toContain(
      "departmentForAgent(hierarchyWithDemoLeads, agent.agentId)",
    );
    expect(source).toContain("DEFAULT_OFFICE_DESK_UIDS.includes(leadDeskUid)");
    expect(source).toContain(
      "DEFAULT_OFFICE_DESK_UIDS.includes(COO_OFFICE.deskId)",
    );
  });

  it("starter schema map has uniform department zones and a capacity-1 COO office zone", () => {
    const map = createStarterOfficeMap({
      workspaceId: "ws",
      officeVersionId: "v1",
      width: 1600,
      height: 900,
    });
    const zone = map.zones.find((entry) => entry.id === "zone_coo_office");
    expect(zone).toBeDefined();
    expect(zone?.capacity).toBe(1);
    expect(zone?.name).toContain("COO (Orchestrator)");
    expect(zone?.shape.points).toEqual([
      { x: 2240, y: 400 },
      { x: 2600, y: 400 },
      { x: 2600, y: 680 },
      { x: 2240, y: 680 },
    ]);
    const verificationZone = map.zones.find(
      (entry) => entry.id === "zone_dept_verification",
    );
    expect(verificationZone?.shape.points).toEqual([
      { x: 2660, y: 400 },
      { x: 3020, y: 400 },
      { x: 3020, y: 680 },
      { x: 2660, y: 680 },
    ]);
  });

  it("all starter zones are within the builder fallback canvas (S7-01, S7-02)", () => {
    const map = createStarterOfficeMap({
      workspaceId: "ws",
      officeVersionId: "v1",
      width: LOCAL_OFFICE_CANVAS_WIDTH,
      height: LOCAL_OFFICE_CANVAS_HEIGHT,
    });
    expect(map.canvas.width).toBe(3600);
    expect(map.canvas.height).toBe(720);
    // S7-01: every starter zone (not only department zones) fits the
    // 3600x720 canvas; desk/lounge zones previously ended at y780.
    expect(map.zones).toHaveLength(12);
    for (const zone of map.zones) {
      for (const point of zone.shape.points) {
        expect(point.x, zone.id + " x").toBeGreaterThanOrEqual(0);
        expect(point.x, zone.id + " x").toBeLessThanOrEqual(map.canvas.width);
        expect(point.y, zone.id + " y").toBeGreaterThanOrEqual(0);
        expect(point.y, zone.id + " y").toBeLessThanOrEqual(map.canvas.height);
      }
    }
  });
});