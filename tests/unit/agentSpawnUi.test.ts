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
    expect(screenSource).toContain("profileForRole(created.id, packet.roleClass");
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

  it("shows an inline packet form before opening the create modal", () => {
    expect(screenSource).toContain('data-testid="agents-spawn-packet-form"');
    expect(screenSource).toContain("handleSpawnMemberForDepartment");
    expect(screenSource).toContain("setSpawnFormTitle(packet.title)");
    expect(screenSource).toContain("setSpawnFormRoleClass(packet.roleClass)");
    expect(screenSource).toContain("setSpawnFormCharacteristics(packet.characteristics)");
    expect(screenSource).toContain('data-testid="agents-spawn-title-input"');
    expect(screenSource).toContain("spawnFormTitle");
    expect(screenSource).toContain('data-testid="agents-spawn-role-class-select"');
    expect(screenSource).toContain("spawnFormRoleClass");
    expect(screenSource).toContain('value="member"');
    expect(screenSource).toContain('value="contractor"');
    expect(screenSource).toContain('value="intern"');
    expect(screenSource).toContain('value="lead"');
    expect(screenSource).toContain("spawnFormCanSpawnLead");
    expect(screenSource).toContain("spawnerProfile?.role");
    expect(screenSource).toContain('data-testid="agents-spawn-characteristics-input"');
    expect(screenSource).toContain("spawnFormCharacteristics");
    expect(screenSource).toContain("handleConfirmSpawnPacketForm");
    expect(screenSource).toContain("handleCancelSpawnPacketForm");
    expect(screenSource).toContain('data-testid="agents-spawn-packet-confirm"');
    expect(screenSource).toContain("Confirm");
    expect(screenSource).toContain('data-testid="agents-spawn-packet-cancel"');
    expect(screenSource).toContain("Cancel");
    expect(screenSource).toContain("roleClass: spawnFormRoleClass");
    expect(screenSource).toContain("title: spawnFormTitle");
    expect(screenSource).toContain("characteristics: spawnFormCharacteristics");
  });

  it("shows role, title, and characteristics in the banner and chat delivery", () => {
    expect(screenSource).toContain("pendingSpawnOrder.roleClass");
    expect(screenSource).toContain("pendingSpawnOrder.title");
    expect(screenSource).toContain("pendingSpawnOrder.characteristics");
    expect(screenSource).toContain("packet.roleClass");
    expect(screenSource).toContain("packet.title");
    expect(screenSource).toContain("packet.characteristics");
  });

  it("rechecks with packet.roleClass and best-effort applies the title", () => {
    expect(screenSource.replace(/\r\n/g, "\n")).toContain(
      "packet.departmentId,\n            packet.roleClass"
    );
    expect(screenSource).toContain("roleClass: packet.roleClass");
    expect(screenSource).toContain('client.call("agents.update"');
    expect(screenSource).toContain("role: packet.title");
  });

  it("rechecks the packet before any gateway create call and aborts on failure (S7-02)", () => {
    const submitSource = screenSource.slice(
      screenSource.indexOf("const handleCreateAgentSubmit")
    );
    expect(submitSource.indexOf("canLeadSpawn(")).toBeLessThan(
      submitSource.indexOf("createGatewayAgent({ client, name })")
    );
    expect(submitSource.indexOf("currentStateWithDemo")).toBeLessThan(
      submitSource.indexOf("createGatewayAgent({ client, name })")
    );
    expect(submitSource).toContain("validatedSpawnPacket = packet");
    expect(submitSource).toContain("rebuiltPacket");
    expect(submitSource).toContain("profileMatches");
  });

  it("surfaces a non-fatal error when the title apply fails (S7-03)", () => {
    expect(screenSource).toContain(
      "Agent created, but its spawn-order title could not be applied."
    );
    expect(screenSource).not.toContain("ignore failures");
    expect(screenSource).not.toContain("Best-effort title apply");
  });

  it("queues spawn delivery when the created agent is not loaded yet and flushes on agents gain (S7-04)", () => {
    expect(screenSource).toContain("pendingSpawnDeliveriesRef");
    expect(screenSource).toContain(
      "pendingSpawnDeliveriesRef.current.set(completion.agentId, {"
    );
    expect(screenSource).toContain("agentId: completion.agentId");
    expect(screenSource).toContain("text: deliveryMessage");
    expect(screenSource).toContain("pendingDeliveries.delete(agentId)");
    expect(screenSource).toContain("[agents, handleChatSend, setError]");
    expect(screenSource).not.toContain("Created agent not loaded yet");
  });

  it("shows an inline form error when the confirm packet is null (S7-05)", () => {
    expect(screenSource).toContain("spawnFormError");
    expect(screenSource).toContain("setSpawnFormError(");
    expect(screenSource).toContain(
      'data-testid="agents-spawn-packet-form-error"'
    );
    const confirmSource = screenSource.slice(
      screenSource.indexOf("handleConfirmSpawnPacketForm"),
      screenSource.indexOf("const persistAvatarProfile")
    );
    expect(confirmSource).toContain("if (!packet) {");
    expect(confirmSource).toContain("setSpawnFormError(");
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
    expect(packet?.roleClass).toBe("member");
    expect(packet?.title).toBe("Agents Member");
    expect(packet?.characteristics).toBe("Spawned Agents member via spawn-by-order");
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
