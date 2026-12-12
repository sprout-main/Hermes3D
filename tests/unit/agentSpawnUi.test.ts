import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveSpawnMemberName } from "@/features/agents/screens/AgentsPageScreen";
import {
  normalizeOfficeHierarchyState,
  profileForRole,
} from "@/lib/office/hierarchy";
import { buildSpawnOrder, canLeadSpawn } from "@/lib/office/departmentSpawn";
import { OFFICE_DEPARTMENTS, departmentRoster } from "@/lib/office/departments";

const screenSource = readFileSync(
  resolve(process.cwd(), "src/features/agents/screens/AgentsPageScreen.tsx"),
  "utf8"
);

describe("agentSpawnUi source guards", () => {
  it("lists departments with roster lead and member count", () => {
    expect(screenSource).toContain('data-testid="agents-departments"');
    expect(screenSource).toContain("OFFICE_DEPARTMENTS.map");
    expect(screenSource).toContain("departmentRoster(stateWithDemoProfiles, liveAgentIds, department.id)");
    expect(screenSource).toContain("withDemoDepartmentLeadProfiles(sourceState, liveAgentIds)");
    expect(screenSource).toContain("row.department.color");
    expect(screenSource).toContain("row.leadAgentId");
    expect(screenSource).toContain("row.memberCount");
    expect(OFFICE_DEPARTMENTS).toHaveLength(5);
  });

  it("gates spawn buttons on hierarchyLoaded and canLeadSpawn", () => {
    expect(screenSource).toContain(
      "canLeadSpawn(stateWithDemoProfiles, leadId, department.id)"
    );
    expect(screenSource).not.toContain(
      "canLeadSpawn(hierarchyState, hierarchyInitiatorAgentId, department.id)"
    );
    expect(screenSource).toContain("row.canSpawn");
    expect(screenSource).toContain('data-testid="agents-departments-loading"');
    expect(screenSource).toContain("Hierarchy loading");
    expect(screenSource).toContain("!hierarchyLoaded ? (");
  });

  it("builds a spawn order packet and opens the create modal", () => {
    expect(screenSource).toContain("buildSpawnOrder(");
    expect(screenSource).toContain("setPendingSpawnOrder(packet)");
    expect(screenSource).toContain("handleSpawnMemberForDepartment");
    expect(screenSource).toContain("Spawn member");
  });

  it("prefills the modal suggested name from the pending packet", () => {
    expect(screenSource).toContain("suggestedName={effectiveSuggestedCreateAgentName}");
    expect(screenSource).toContain("resolveSpawnMemberName(");
    expect(screenSource).toContain("pendingSpawnOrder.departmentId");
  });

  it("applies the packet hierarchy profile on create submit success", () => {
    expect(screenSource).toContain("profileForRole(created.id, packet.profile.role");
    expect(screenSource).toContain("reportsToAgentId: packet.profile.reportsToAgentId");
    expect(screenSource).toContain("teamId: packet.profile.teamId");
    expect(screenSource).toContain("departmentId: packet.profile.departmentId");
    expect(screenSource).toContain("settingsCoordinator.schedulePatch({ hierarchy: nextHierarchy }, 0)");
    expect(screenSource).toContain("setHierarchyState(nextHierarchy)");
    expect(screenSource).toContain("setPendingSpawnOrder(null)");
  });

  it("builds spawn packets from the roster lead, not the initiator proxy", () => {
    const normalizedSource = screenSource.replace(/\r\n/g, "\n");
    expect(normalizedSource).toContain("buildSpawnOrder(\n        stateWithDemoProfiles,\n        leadId,");
    expect(normalizedSource).toContain("departmentRoster(\n        stateWithDemoProfiles,");
    expect(screenSource).not.toContain("hierarchyInitiatorAgentId,\n        departmentId");
  });

  it("rechecks the packet at submit before applying the profile", () => {
    expect(screenSource).toContain("currentStateWithDemo");
    expect(screenSource).toContain("packet.fromLeadId");
    expect(screenSource).toContain("packet.departmentId");
    expect(screenSource).toContain("rebuiltPacket");
    expect(screenSource).toContain("profileMatches");
    expect(screenSource).toContain("hierarchy profile was not applied");
  });

  it("clears the pending packet on generic open and create timeout", () => {
    expect(screenSource).toContain("handleOpenCreateAgentModal");
    expect(screenSource).toContain("setPendingSpawnOrder(null)");
    expect(screenSource).toContain("Agent creation timed out.");
  });

  it("renders the pending packet banner and delivers task plus guidelines", () => {
    expect(screenSource).toContain('data-testid="agents-spawn-packet-banner"');
    expect(screenSource).toContain("pendingSpawnOrder.taskSummary");
    expect(screenSource).toContain("pendingSpawnOrder.guidelines.map");
    expect(screenSource).toContain("spawnPacketForDelivery");
    expect(screenSource).toContain("handleChatSend(");
    expect(screenSource).toContain("...packet.guidelines");
  });

  it("keeps the existing hierarchy spawn gate note", () => {
    expect(screenSource).toContain('data-testid="agents-spawn-hierarchy-note"');
    expect(screenSource).toContain("Spawning disabled by hierarchy role");
  });
});

describe("resolveSpawnMemberName", () => {
  it("suggests dept-member-n starting at 1", () => {
    expect(resolveSpawnMemberName("strategy", [])).toBe("strategy-member-1");
    expect(resolveSpawnMemberName("agents", ["demo-lead-agents"])).toBe("agents-member-1");
  });

  it("skips taken ids case-insensitively", () => {
    expect(resolveSpawnMemberName("strategy", ["strategy-member-1"])).toBe("strategy-member-2");
    expect(
      resolveSpawnMemberName("strategy", ["Strategy-Member-1", "strategy-member-2", "x"])
    ).toBe("strategy-member-3");
  });

  it("normalizes the department id", () => {
    expect(resolveSpawnMemberName("  Agents ", [])).toBe("agents-member-1");
  });
});

describe("spawn packet helpers against the screen wiring contract", () => {
  const state = normalizeOfficeHierarchyState({
    byAgentId: {
      "demo-lead-agents": profileForRole("demo-lead-agents", "lead", {
        departmentId: "agents",
        teamId: "agents",
      }),
      "demo-lead-strategy": profileForRole("demo-lead-strategy", "lead", {
        departmentId: "strategy",
        teamId: "strategy",
      }),
    },
  });

  it("canLeadSpawn only for the lead own department", () => {
    expect(canLeadSpawn(state, "demo-lead-agents", "agents")).toBe(true);
    expect(canLeadSpawn(state, "demo-lead-agents", "strategy")).toBe(false);
    expect(canLeadSpawn(state, "missing-agent", "agents")).toBe(false);
  });

  it("buildSpawnOrder carries the member profile and naming matches", () => {
    const packet = buildSpawnOrder(
      state,
      "demo-lead-agents",
      "agents",
      "Spawned Agents member via spawn-by-order"
    );
    expect(packet).not.toBeNull();
    expect(packet?.profile).toEqual({
      role: "member",
      teamId: "agents",
      departmentId: "agents",
      reportsToAgentId: "demo-lead-agents",
    });
    expect(packet?.guidelines.length).toBeGreaterThan(0);
    expect(resolveSpawnMemberName(packet?.departmentId ?? "", ["agents-member-1"])).toBe(
      "agents-member-2"
    );
    expect(buildSpawnOrder(state, "demo-lead-agents", "strategy", "task")).toBeNull();
    expect(buildSpawnOrder(state, "demo-lead-agents", "agents", "   ")).toBeNull();
  });

  it("roster resolves lead and members for the departments list", () => {
    const stateWithMember = normalizeOfficeHierarchyState({
      ...state,
      byAgentId: {
        ...state.byAgentId,
        "agents-member-1": profileForRole("agents-member-1", "member", {
          departmentId: "agents",
          teamId: "agents",
          reportsToAgentId: "demo-lead-agents",
        }),
      },
    });
    const roster = departmentRoster(
      stateWithMember,
      ["demo-lead-agents", "demo-lead-strategy", "agents-member-1"],
      "agents"
    );
    expect(roster.leadAgentId).toBe("demo-lead-agents");
    expect(roster.members.map((entry) => entry.agentId)).toEqual(["agents-member-1"]);
    const agentsDept = OFFICE_DEPARTMENTS.find((entry) => entry.id === "agents");
    expect(agentsDept?.color).toBe("#9333ea");
    expect(agentsDept?.placeId).toBe("server_room");
  });
});
