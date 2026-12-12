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
  QA_LAB_END_X,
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
  markDepartmentAreasMigrationApplied,
  markDepartmentRoomsMigrationApplied,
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
        roomId: "qa-lab",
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
    expect(CANVAS_W).toBe(2400);
    expect(CANVAS_H).toBe(1800);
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
    // S6-08: architecture desks clear the south wall inner edge
    // (room rect bottom 720 minus wall thickness 8 = 712); desks 3/4
    // sit at y655 (bottom 710), moved north 5px from y660.
    for (const desk of OFFICE_DEPARTMENT_DESKS.filter((d) =>
      d._uid.startsWith("dept-architecture-"),
    )) {
      expect(desk.y + deskH, desk._uid + " bottom vs south wall inner").toBeLessThanOrEqual(712);
      expect(getItemBounds(desk).y + getItemBounds(desk).h, desk._uid).toBeLessThanOrEqual(712);
    }
    expect(
      OFFICE_DEPARTMENT_DESKS.find((d) => d._uid === "dept-architecture-desk-3")?.y,
    ).toBe(655);
    expect(
      OFFICE_DEPARTMENT_DESKS.find((d) => d._uid === "dept-architecture-desk-4")?.y,
    ).toBe(655);
    // Agents/architecture clusters moved into the east wing (x>=1900,
    // east of QA_LAB_END_X); other clusters stay west.
    for (const desk of OFFICE_DEPARTMENT_DESKS.filter(
      (d) =>
        d._uid.startsWith("dept-agents-") ||
        d._uid.startsWith("dept-architecture-"),
    )) {
      expect(desk.x).toBeGreaterThanOrEqual(1900);
    }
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
      expect(relocated?.x).toBeGreaterThanOrEqual(1900);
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
      x: 1950,
      y: 165,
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
      expect(result.find((i) => i._uid === "dept-agents-desk-2")).toMatchObject({
        x: 2060,
        y: 165,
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

  it("verification lead seat cell is strict-BFS-reached from ROAM_POINTS[0] (S6-09, defaults grid)", () => {
    // Probe verdict: widening the gym-east/QA-west doors alone leaves
    // BFS seen-count unchanged (5285, tunnel sealed by kettlebell and
    // test_bench pads); the QA east-wall corridor (gap y550-650) from
    // the east wing south loop is the connecting fix (5299 cells).
    const grid = buildNavGrid(materializeDefaults("office"));
    const cols = Math.ceil(CANVAS_W / 25);
    const rows = Math.ceil(CANVAS_H / 25);
    const seen = new Uint8Array(cols * rows);
    const stack: Array<[number, number]> = [
      [Math.floor(ROAM_POINTS[0].x / 25), Math.floor(ROAM_POINTS[0].y / 25)],
    ];
    while (stack.length > 0) {
      const [c, r] = stack.pop() as [number, number];
      const idx = r * cols + c;
      if (seen[idx] || grid[idx]) continue;
      seen[idx] = 1;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nc = c + dc;
        const nr = r + dr;
        if (nc >= 0 && nr >= 0 && nc < cols && nr < rows && !seen[nr * cols + nc]) {
          stack.push([nc, nr]);
        }
      }
    }
    // Verification lead desk seat point (1406,608) -> cell (56,24).
    expect(grid[24 * cols + 56], "lead seat cell (56,24) free").toBe(0);
    expect(seen[24 * cols + 56], "lead seat cell (56,24) ROAM-reached").toBe(1);
    expect(seen[23 * cols + 61], "QA east door tunnel (61,23) ROAM-reached").toBe(1);
    // Widened north tunnel row11 is free (still a sealed pocket).
    expect(grid[11 * cols + 53], "gym/QA north tunnel (53,11) free").toBe(0);
    expect(seen[11 * cols + 53], "gym/QA north tunnel (53,11) sealed pocket").toBe(0);
  });
});
describe("department rooms in furnitureDefaults", () => {
  const buildRoomLayout = () => {
    const base = materializeDefaults("office");
    let layout = ensureOfficeDepartmentRooms(base);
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

  it("department metadata carries room and lead desk ids; COO_OFFICE is exact", () => {
    const expected: Record<string, [string, string]> = {
      strategy: ["room-strategy", "dept-strategy-lead-desk"],
      architecture: ["room-architecture", "dept-architecture-lead-desk"],
      agents: ["room-agents", "dept-agents-lead-desk"],
      experience: ["room-experience", "dept-experience-lead-desk"],
      verification: ["qa-lab", "dept-verification-lead-desk"],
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
    expect(DEPARTMENT_ROOM_RECTS.strategy).toEqual({
      x: 185,
      y: 100,
      w: 295,
      h: 240,
    });
    expect(DEPARTMENT_ROOM_RECTS.architecture).toEqual({
      x: 1910,
      y: 495,
      w: 290,
      h: 225,
    });
    expect(DEPARTMENT_ROOM_RECTS.agents).toEqual({
      x: 1910,
      y: 125,
      w: 290,
      h: 250,
    });
    expect(DEPARTMENT_ROOM_RECTS.experience).toEqual({
      x: 70,
      y: 360,
      w: 650,
      h: 145,
    });
    expect(COO_OFFICE_ROOM_RECT).toEqual({ x: 875, y: 205, w: 170, h: 125 });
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
    // Verification lead desk sits inside the QA lab, west of its east wall.
    const verificationLead = getItemBounds(
      mustByUid(layout, "dept-verification-lead-desk"),
    );
    expect(verificationLead.x + verificationLead.w).toBeLessThanOrEqual(
      QA_LAB_END_X,
    );
    const cooDesk = mustByUid(layout, COO_OFFICE.deskId);
    // Cubicle type: the desk pipeline (deskItems, getDeskLocations,
    // assignment, monitor) is cubicle-only; executive_desk is dead there.
    expect(cooDesk.type).toBe("desk_cubicle");
    expect(cooDesk.w).toBe(130);
    expect(boundsInsideRect(COO_OFFICE_ROOM_RECT, getItemBounds(cooDesk))).toBe(
      true,
    );
  });

  it("builds walled rooms with doors, keeps new items in LOCAL bounds, lead desks overlap nothing pre-existing", () => {
    const { base, layout } = buildRoomLayout();
    for (const dept of OFFICE_DEPARTMENTS.filter(
      (entry) => entry.id !== "verification",
    )) {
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
    }
    expect(
      layout.filter(
        (item) =>
          item.type === "wall" && item._uid.startsWith("coo-office-wall-"),
      ).length,
    ).toBeGreaterThan(0);
    // Verification room is the existing QA lab: its outer walls remain.
    expect(
      layout.some((item) => item.type === "wall" && item.x === QA_LAB_END_X),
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

    const overlaps = (
      a: { x: number; y: number; w: number; h: number },
      b: { x: number; y: number; w: number; h: number },
    ) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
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
  });

  it("room ensures are idempotent and flag-gated (deletions stay deleted)", () => {
    const { layout } = buildRoomLayout();
    const again = ensureOfficeCooOffice(
      ensureOfficeVerificationLeadDesk(ensureOfficeDepartmentRooms(layout)),
    );
    expect(again).toBe(layout);

    const stripped = layout.filter(
      (item) =>
        item._uid !== "dept-agents-lead-desk" &&
        item._uid !== "coo-office-desk" &&
        item._uid !== "room-agents-wall-1",
    );
    markDepartmentRoomsMigrationApplied();
    try {
      expect(hasDepartmentRoomsMigrationApplied()).toBe(true);
      expect(ensureOfficeDepartmentRooms(stripped)).toBe(stripped);
      expect(ensureOfficeVerificationLeadDesk(stripped)).toBe(stripped);
      expect(ensureOfficeCooOffice(stripped)).toBe(stripped);
      expect(
        stripped.some((item) => item._uid === "dept-agents-lead-desk"),
      ).toBe(false);
    } finally {
      try {
        localStorage.removeItem(DEPARTMENT_ROOMS_MIGRATION_KEY);
      } catch {
        // jsdom storage unavailable; nothing leaked to clean up.
      }
    }
    expect(hasDepartmentRoomsMigrationApplied()).toBe(false);
  });

  it("lead desks, COO desk and all architecture/experience member desks are astar-reachable from ROAM_POINTS[0]", () => {
    const { layout } = buildRoomLayout();
    const grid = buildNavGrid(layout);
    const origin = ROAM_POINTS[0];
    const expectSeatReachable = (item: FurnitureItem, dx: number) => {
      // Seat point mirrors getDeskLocations in navigation.ts.
      const path = astar(origin.x, origin.y, item.x + dx, item.y - 5, grid);
      expect(path.length, item._uid).toBeGreaterThan(0);
    };
    for (const dept of OFFICE_DEPARTMENTS.filter(
      (entry) => entry.id !== "verification",
    )) {
      expectSeatReachable(mustByUid(layout, dept.leadDeskId), 40);
    }
    // COO desk seat comes from getDeskLocations (south, chair-side):
    // cubicle type puts it in the desk pipeline, south seat in the
    // genuine interior corridor south of the desk.
    const cooDesk = mustByUid(layout, COO_OFFICE.deskId);
    expect(cooDesk.type).toBe("desk_cubicle");
    const cooIndex = layout
      .filter((item) => item.type === "desk_cubicle")
      .findIndex((item) => item._uid === COO_OFFICE.deskId);
    const cooSeat = getDeskLocations(layout)[cooIndex];
    expect(cooSeat).toEqual({ x: 948, y: 285 });
    expect(
      astar(origin.x, origin.y, cooSeat.x, cooSeat.y, grid).length,
      COO_OFFICE.deskId,
    ).toBeGreaterThan(0);
    // Strategy member seat: desk-2 (desks 1/3 first-free cells are
    // sealed by the pre-existing meeting-table nav pad).
    expectSeatReachable(mustByUid(layout, "dept-strategy-desk-2"), 40);
    expectSeatReachable(mustByUid(layout, "dept-agents-desk-1"), 40);
    // All architecture and experience member seats (strict):
    for (const deskId of OFFICE_DEPARTMENT_DESK_IDS.architecture) {
      expectSeatReachable(mustByUid(layout, deskId), 40);
    }
    for (const deskId of OFFICE_DEPARTMENT_DESK_IDS.experience) {
      expectSeatReachable(mustByUid(layout, deskId), 40);
    }
    // Verification lead desk: reachable from inside the QA lab, and
    // from ROAM_POINTS[0] via the QA east-wall corridor (strict BFS
    // over the defaults grid asserted in the desk-clusters suite).
    const verificationLead = mustByUid(layout, "dept-verification-lead-desk");
    const interiorPath = astar(
      1420,
      590,
      verificationLead.x + 40,
      verificationLead.y - 5,
      grid,
    );
    expect(interiorPath.length, verificationLead._uid).toBeGreaterThan(0);
  });

  it("architecture, experience and COO interiors are BFS-reachable through their doors (strict, no snapped seats)", () => {
    const { layout } = buildRoomLayout();
    const grid = buildNavGrid(layout);
    const cols = Math.ceil(CANVAS_W / 25);
    const rows = Math.ceil(CANVAS_H / 25);
    const seen = new Uint8Array(cols * rows);
    const stack: Array<[number, number]> = [
      [Math.floor(ROAM_POINTS[0].x / 25), Math.floor(ROAM_POINTS[0].y / 25)],
    ];
    while (stack.length > 0) {
      const [c, r] = stack.pop() as [number, number];
      const idx = r * cols + c;
      if (seen[idx] || grid[idx]) continue;
      seen[idx] = 1;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nc = c + dc;
        const nr = r + dr;
        if (nc >= 0 && nr >= 0 && nc < cols && nr < rows && !seen[nr * cols + nc]) {
          stack.push([nc, nr]);
        }
      }
    }
    const expectCellSeen = (c: number, r: number, label: string) => {
      expect(grid[r * cols + c], label + " blocked").toBe(0);
      expect(seen[r * cols + c], label).toBe(1);
    };
    // Architecture: north door passage col79 rows19-20 into the
    // north seat corridor cols78-82 rows21-22 (no shelf sealing it).
    expectCellSeen(79, 19, "architecture door passage");
    expectCellSeen(79, 21, "architecture seat corridor");
    expectCellSeen(78, 22, "architecture seat corridor west");
    expectCellSeen(82, 22, "architecture seat corridor east");
    // Experience: east door row16 into the seat corridor row16
    // (cols4-26) north of the moved cluster row y425.
    expectCellSeen(28, 16, "experience door pocket");
    expectCellSeen(25, 16, "experience lead seat row");
    expectCellSeen(10, 16, "experience seat corridor");
    expectCellSeen(5, 16, "experience seat corridor west");
    // COO: south door passage col37 rows12-13 into corridor row11
    // south of the flush-north desk (chair-side seat cell 37,11).
    expectCellSeen(37, 12, "coo door passage");
    expectCellSeen(37, 11, "coo interior corridor");
  });

  it("strategy room strips art-room items inside its rect; new walls/accessories only cross allowlisted defaults", () => {
    const { base, layout } = buildRoomLayout();
    // Art items intersecting the strategy rect are gone from the
    // ensured layout (north art wall strip + plant at 280,60 remain).
    expect(layout.some((i) => i.type === "easel")).toBe(false);
    expect(
      layout.some((i) => i.type === "wall" && i.x === 260 && i.y === 40 && i.w === 8),
    ).toBe(false);
    expect(
      layout.some((i) => i.type === "door" && i.x === 420 && i.y === 150),
    ).toBe(false);
    expect(
      layout.some((i) => i.type === "wall" && i.x === 260 && i.y === 40 && i.h === 8),
    ).toBe(true);
    const overlaps = (
      a: { x: number; y: number; w: number; h: number },
      b: { x: number; y: number; w: number; h: number },
    ) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    // Allowlist: pre-existing furniture the strategy cluster already
    // overlaps in defaults (meeting table/chairs, desk row tops) plus
    // art items stripped above (probe against defaults, by type@x,y).
    const allowedHits = new Set([
      "round_table@50,50",
      "chair@200,90",
      "chair@180,170",
      "lamp@430,100",
      "trash@170,290",
      "desk_cubicle@100,300",
      "desk_cubicle@300,300",
      "wall@260,40",
      "wall@430,40",
      "easel@278,84",
      "door@420,150",
    ]);
    const strategyItems = layout.filter(
      (i) =>
        (i.type === "wall" && i._uid.startsWith("room-strategy-wall-")) ||
        i._uid.startsWith("room-strategy-chair") ||
        i._uid.startsWith("room-strategy-plant") ||
        i._uid.startsWith("room-strategy-lamp") ||
        i._uid.startsWith("room-strategy-monitor"),
    );
    expect(strategyItems.length).toBeGreaterThan(0);
    for (const item of strategyItems) {
      const bounds = getItemBounds(item);
      for (const existing of base) {
        if (!overlaps(bounds, getItemBounds(existing))) continue;
        const key = existing.type + "@" + existing.x + "," + existing.y;
        expect(allowedHits.has(key), item._uid + " x " + key).toBe(true);
      }
    }
    // Lead chair is inside the room (east of the lead desk).
    const chair = mustByUid(layout, "room-strategy-chair");
    expect(
      boundsInsideRect(DEPARTMENT_ROOM_RECTS.strategy, getItemBounds(chair)),
    ).toBe(true);
  });

  it("rooms migration flag is namespace-scoped: hermes deletions stay deleted, default namespace re-adds", () => {
    const { layout } = buildRoomLayout();
    const stripped = layout.filter(
      (item) => item._uid !== "dept-agents-lead-desk",
    );
    markDepartmentRoomsMigrationApplied("hermes");
    try {
      expect(hasDepartmentRoomsMigrationApplied("hermes")).toBe(true);
      expect(hasDepartmentRoomsMigrationApplied()).toBe(false);
      expect(ensureOfficeDepartmentRooms(stripped, "hermes")).toBe(stripped);
      expect(
        ensureOfficeDepartmentRooms(stripped).some(
          (item) => item._uid === "dept-agents-lead-desk",
        ),
      ).toBe(true);
    } finally {
      try {
        localStorage.removeItem(
          DEPARTMENT_ROOMS_MIGRATION_KEY + ":hermes",
        );
      } catch {
        // jsdom storage unavailable; nothing leaked to clean up.
      }
    }
    expect(hasDepartmentRoomsMigrationApplied("hermes")).toBe(false);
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

  it("starter schema map has a capacity-1 COO office zone", () => {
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
  });
});
