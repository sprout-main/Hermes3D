// Sprint-2 hierarchy UI wiring: OfficeScreen loads hierarchy state from
// studio settings, passes it to the 3D nameplate and the agent editor
// panel, and the panel saves a profileForRole-derived profile back through
// the studio settings coordinator. Source guards plus one functional panel render.

import { readFileSync } from "node:fs";
import { createElement } from "react";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { AgentEditorModal } from "@/features/agents/components/AgentEditorModal";
import { createDefaultAgentAvatarProfile } from "@/lib/avatars/profile";
import {
  normalizeOfficeHierarchyState,
  profileForRole,
  type AgentHierarchyProfile,
} from "@/lib/office/hierarchy";
import type { AgentState } from "@/features/agents/state/store";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";

vi.mock("@/features/agents/components/AgentAvatarPreview3D", () => ({
  AgentAvatarPreview3D: () =>
    createElement("div", { "data-testid": "avatar-preview-3d" }, "preview"),
}));

vi.mock("@/features/agents/components/inspect/AgentBrainPanel", () => ({
  AgentBrainPanel: () =>
    createElement("div", { "data-testid": "brain-panel" }, "brain"),
}));

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..", "..");
const readSource = (relativePath: string): string =>
  readFileSync(resolve(REPO_ROOT, relativePath), "utf8");

const buildAgent = (agentId: string, name: string): AgentState =>
  ({
    agentId,
    name,
    avatarProfile: createDefaultAgentAvatarProfile("seed-" + agentId),
    avatarSeed: "seed-" + agentId,
    avatarUrl: null,
    status: "idle",
    sessionCreated: false,
    awaitingUserInput: false,
    hasUnseenActivity: false,
    outputLines: [],
    lastResult: null,
    lastDiff: null,
    runId: null,
    runStartedAt: null,
    streamText: null,
    thinkingTrace: null,
    latestOverride: null,
    latestOverrideKind: null,
    lastAssistantMessageAt: null,
    lastActivityAt: null,
    latestPreview: null,
    lastUserMessage: null,
    draft: "",
    queuedMessages: [],
    sessionSettingsSynced: false,
    historyLoadedAt: null,
    historyFetchLimit: null,
    historyFetchedCount: null,
    historyMaybeTruncated: false,
    toolCallingEnabled: true,
    showThinkingTraces: false,
    sessionKey: "session-" + agentId,
    model: undefined,
    thinkingLevel: undefined,
  }) as AgentState;

describe("office hierarchy UI wiring (source guards)", () => {
  it("OfficeScreen loads hierarchy from studio settings and saves it back", () => {
    const screenSource = readSource(
      "src/features/office/screens/OfficeScreen.tsx",
    );
    expect(screenSource).toContain("resolveOfficeHierarchy(settings)");
    expect(screenSource).toContain("loadSettings({ maxAgeMs: 30_000 })");
    expect(screenSource).toContain("normalizeOfficeHierarchyState");
    // CR2-07: saves go through the settings coordinator, not a direct PUT.
    expect(screenSource).toContain(
      "schedulePatch({ hierarchy: nextState }, 0)",
    );
    expect(screenSource).toContain("flushPending()");
    expect(screenSource).not.toContain(
      "updateStudioSettings({ hierarchy: nextState })",
    );
    expect(screenSource).toContain("updatedAt: new Date().toISOString()");
    expect(screenSource).toContain("handleHierarchyProfileSave");
  });

  it("gates the hierarchy editor on load and force-refetches before saving (CR2-01)", () => {
    const screenSource = readSource(
      "src/features/office/screens/OfficeScreen.tsx",
    );
    expect(screenSource).toContain("officeHierarchyLoaded");
    expect(screenSource).toContain("setOfficeHierarchyLoaded(true)");
    const handlerIndex = screenSource.indexOf("handleHierarchyProfileSave");
    expect(handlerIndex).toBeGreaterThan(-1);
    const handlerSlice = screenSource.slice(
      handlerIndex,
      screenSource.indexOf("useOfficeFloorRuntimePersistence", handlerIndex),
    );
    const refetchIndex = handlerSlice.indexOf(
      "loadSettings({ force: true })",
    );
    const saveIndex = handlerSlice.indexOf(
      "schedulePatch({ hierarchy: nextState }, 0)",
    );
    expect(refetchIndex).toBeGreaterThan(-1);
    expect(saveIndex).toBeGreaterThan(refetchIndex);
    expect(handlerSlice).not.toContain("updateStudioSettings");
    expect(handlerSlice).toContain(
      "resolveOfficeHierarchy(refetchedSettings)",
    );
    // The save must be built from the refetched snapshot, not local state.
    expect(handlerSlice).not.toContain("...officeHierarchy,");
    expect(handlerSlice).not.toContain("officeHierarchy.teams");
    expect(handlerSlice).not.toContain("officeHierarchy.byAgentId");
  });

  it("persists team lead/manager from the save payload onto the selected team (CR2-14)", () => {
    const screenSource = readSource(
      "src/features/office/screens/OfficeScreen.tsx",
    );
    const handlerIndex = screenSource.indexOf("handleHierarchyProfileSave");
    expect(handlerIndex).toBeGreaterThan(-1);
    const handlerSlice = screenSource.slice(
      handlerIndex,
      screenSource.indexOf("useOfficeFloorRuntimePersistence", handlerIndex),
    );
    // The handler accepts the modal's extra lead/manager fields and writes
    // them only onto the profile's selected team; undefined preserves the
    // stored value, explicit null (None/cleared) writes null.
    expect(handlerSlice).toContain("leadAgentId?: string | null");
    expect(handlerSlice).toContain("managerAgentId?: string | null");
    expect(handlerSlice).toContain("profile.leadAgentId !== undefined");
    expect(handlerSlice).toContain("profile.managerAgentId !== undefined");
    expect(handlerSlice).toContain("team.id === profile.teamId");
    expect(handlerSlice).toContain("{ leadAgentId: nextLeadAgentId }");
    expect(handlerSlice).toContain("{ managerAgentId: nextManagerAgentId }");
    // CR2-01 force-refetch and CR2-07 coordinator save stay in this handler.
    expect(handlerSlice.indexOf("loadSettings({ force: true })")).toBeLessThan(
      handlerSlice.indexOf("schedulePatch({ hierarchy: nextState }, 0)"),
    );
    // Verified in hierarchy.ts: normalize preserves lead/manager on teams
    // (memberAgentIds alone is derived from profiles), so values written
    // above survive normalization on save and on reload.
    const hierarchySource = readSource("src/lib/office/hierarchy.ts");
    expect(hierarchySource).toContain(
      "leadAgentId: coerceNullableString(value.leadAgentId)",
    );
    expect(hierarchySource).toContain(
      "managerAgentId: coerceNullableString(value.managerAgentId)",
    );
  });

  it("OfficeScreen passes hierarchyState to RetroOffice3D and the editor modal", () => {
    const screenSource = readSource(
      "src/features/office/screens/OfficeScreen.tsx",
    );
    const retroIndex = screenSource.indexOf("<RetroOffice3D");
    expect(retroIndex).toBeGreaterThan(-1);
    expect(screenSource.slice(retroIndex)).toContain(
      "hierarchyState={officeHierarchy}",
    );
    const modalIndex = screenSource.indexOf("<AgentEditorModal");
    expect(modalIndex).toBeGreaterThan(-1);
    const modalProps = screenSource.slice(
      modalIndex,
      screenSource.indexOf("/>", modalIndex),
    );
    expect(modalProps).toContain(
      "officeHierarchyLoaded ? officeHierarchy : null",
    );
    expect(modalProps).toContain(
      "officeHierarchyLoaded ? handleHierarchyProfileSave : undefined",
    );
  });

  it("RetroOffice3D nameplate subtitle combines role + team + gateway subtitle (CR2-16)", () => {
    const retro = readSource("src/features/retro-office/RetroOffice3D.tsx");
    expect(retro).toContain("hierarchyState?: OfficeHierarchyState | null");
    expect(retro).toContain("agentTeam(hierarchyState, agent.id)");
    expect(retro).toContain("hierarchyProfile.role");
    expect(retro).toContain("hierarchySubtitle");
    // Combined, not replaced: role+team first (only when a team is set),
    // gateway subtitle appended; no team -> gateway subtitle alone via
    // the hierarchySubtitle ?? gatewaySubtitle fallthrough. The 20-char
    // clamp lives downstream in formatAgentSubtitleText.
    expect(retro).toContain("gatewaySubtitle");
    expect(retro).toContain("hierarchyProfile && hierarchyTeam");
    expect(retro).toContain('join(" · ")');
    expect(retro).toContain("subtitle={hierarchySubtitle ?? gatewaySubtitle}");
  });

  it("OfficeScreen gates standup starts on explicit canCallMeetings=false profiles (CR2-08)", () => {
    const screenSource = readSource(
      "src/features/office/screens/OfficeScreen.tsx",
    );
    // Pure local helper: undefined profile = allowed (backward compat),
    // explicit profile with canCallMeetings=false = blocked.
    expect(screenSource).toContain("const canInitiateStandup");
    expect(screenSource).toContain(
      "return !profile || profile.canCallMeetings;",
    );
    expect(screenSource).toContain("cannot call meetings");
    // The pending-effect funnel (shared by chat-intent and 2D clicks)
    // applies the gate...
    const triggerStart = screenSource.indexOf("const triggerStandupMeeting");
    expect(triggerStart).toBeGreaterThan(-1);
    const triggerSlice = screenSource.slice(
      triggerStart,
      screenSource.indexOf("handleGithubReviewDismiss", triggerStart),
    );
    expect(triggerSlice).toContain("canInitiateStandup");
    // ...and the 3D round-table handler applies the same gate, so it is
    // not gated differently from 2D.
    const retroIndex = screenSource.indexOf("<RetroOffice3D");
    const startRequestedIndex = screenSource.indexOf(
      "onStandupStartRequested",
      retroIndex,
    );
    expect(startRequestedIndex).toBeGreaterThan(-1);
    const startRequestedSlice = screenSource.slice(
      startRequestedIndex,
      screenSource.indexOf("onMonitorSelect", startRequestedIndex),
    );
    expect(startRequestedSlice).toContain("canInitiateStandup");
    expect(startRequestedSlice).toContain("resolveStandupInitiatorAgent");
  });

  it("agent editor panel binds hierarchy controls to profileForRole flags", () => {
    const panel = readSource(
      "src/features/agents/components/AgentEditorModal.tsx",
    );
    expect(panel).toContain("HierarchyAssignmentPanel");
    expect(panel).toContain("profileForRole(agent.agentId, role");
    expect(panel).toContain("hierarchyFlagsForRole(role)");
    expect(panel).toContain("Reports to");
    expect(panel).toContain("Save hierarchy");
    for (const role of [
      "owner",
      "executive",
      "manager",
      "lead",
      "member",
      "contractor",
      "intern",
    ]) {
      expect(panel).toContain('"' + role + '"');
    }
  });
});

describe("AgentEditorModal hierarchy section", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("saves a role-derived profile for the selected agent", async () => {
    const agentOne = buildAgent("agent-1", "Agent One");
    const agentTwo = buildAgent("agent-2", "Agent Two");
    type HierarchySavePayload = AgentHierarchyProfile & {
      leadAgentId?: string | null;
      managerAgentId?: string | null;
    };
    const savedProfiles: HierarchySavePayload[] = [];
    const onHierarchySave = vi.fn(async (profile: HierarchySavePayload) => {
      savedProfiles.push(profile);
    });
    const hierarchyState = normalizeOfficeHierarchyState({
      byAgentId: {
        "agent-1": profileForRole("agent-1", "lead", {
          teamId: "verification",
          reportsToAgentId: "agent-2",
        }),
      },
    });

    render(
      createElement(AgentEditorModal, {
        open: true,
        client: {} as GatewayClient,
        agents: [agentOne, agentTwo],
        agent: agentOne,
        onClose: () => {},
        onAvatarSave: () => {},
        hierarchyState,
        onHierarchySave,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Hierarchy/ }));

    const roleSelect = screen.getByLabelText("Role") as HTMLSelectElement;
    expect(roleSelect.value).toBe("lead");
    expect(screen.getByLabelText("Team")).toHaveValue("verification");
    expect(screen.getByLabelText("Reports to")).toHaveValue("agent-2");
    expect(screen.getByText("Approve").parentElement?.textContent).toContain(
      "No",
    );
    expect(screen.getByText("Delegate").parentElement?.textContent).toContain(
      "Yes",
    );

    fireEvent.change(roleSelect, { target: { value: "member" } });
    fireEvent.change(screen.getByLabelText("Team"), {
      target: { value: "strategy" },
    });
    // CR2-14: lead/manager ride the save payload for the selected team.
    fireEvent.change(screen.getByLabelText("Team lead"), {
      target: { value: "agent-2" },
    });
    fireEvent.change(screen.getByLabelText("Team manager"), {
      target: { value: "agent-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save hierarchy" }));

    await waitFor(() => expect(onHierarchySave).toHaveBeenCalledTimes(1));
    expect(onHierarchySave).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "agent-1",
        role: "member",
        teamId: "strategy",
        departmentId: "strategy",
        reportsToAgentId: "agent-2",
        canDelegate: false,
        canReview: false,
        canApprove: false,
        canCallMeetings: false,
        leadAgentId: "agent-2",
        managerAgentId: "agent-1",
      }),
    );

    // CR2-14 persistence: applying the emitted payload the way
    // OfficeScreen.handleHierarchyProfileSave does (lead/manager onto the
    // selected team, then normalize) lands lead/manager on that team,
    // while the stored profile itself carries neither field.
    const savedProfile = savedProfiles[0];
    if (!savedProfile) throw new Error("expected a hierarchy save payload");
    const persisted = normalizeOfficeHierarchyState({
      byAgentId: { [savedProfile.agentId]: savedProfile },
      teams: hierarchyState.teams.map((team) =>
        team.id === savedProfile.teamId
          ? {
              ...team,
              leadAgentId: savedProfile.leadAgentId ?? null,
              managerAgentId: savedProfile.managerAgentId ?? null,
            }
          : team,
      ),
    });
    const strategyTeam = persisted.teams.find(
      (team) => team.id === "strategy",
    );
    expect(strategyTeam?.leadAgentId).toBe("agent-2");
    expect(strategyTeam?.managerAgentId).toBe("agent-1");
    expect(strategyTeam?.memberAgentIds).toContain("agent-1");
    expect(persisted.byAgentId["agent-1"]?.teamId).toBe("strategy");
    expect(persisted.byAgentId["agent-1"]).not.toHaveProperty("leadAgentId");
    expect(persisted.byAgentId["agent-1"]).not.toHaveProperty(
      "managerAgentId",
    );
  });

  it("emits null lead/manager when cleared to None, persisted as null on the team (CR2-14)", async () => {
    const agentOne = buildAgent("agent-1", "Agent One");
    const agentTwo = buildAgent("agent-2", "Agent Two");
    type HierarchySavePayload = AgentHierarchyProfile & {
      leadAgentId?: string | null;
      managerAgentId?: string | null;
    };
    const savedProfiles: HierarchySavePayload[] = [];
    const onHierarchySave = vi.fn(async (profile: HierarchySavePayload) => {
      savedProfiles.push(profile);
    });
    const hierarchyState = normalizeOfficeHierarchyState({
      byAgentId: {
        "agent-1": profileForRole("agent-1", "member", {
          teamId: "verification",
        }),
      },
      teams: [
        {
          id: "verification",
          name: "verification",
          leadAgentId: "agent-2",
          managerAgentId: "agent-2",
          departmentId: "verification",
        },
      ],
    });
    expect(
      hierarchyState.teams.find((team) => team.id === "verification")
        ?.leadAgentId,
    ).toBe("agent-2");

    render(
      createElement(AgentEditorModal, {
        open: true,
        client: {} as GatewayClient,
        agents: [agentOne, agentTwo],
        agent: agentOne,
        onClose: () => {},
        onAvatarSave: () => {},
        hierarchyState,
        onHierarchySave,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Hierarchy/ }));
    expect(screen.getByLabelText("Team lead")).toHaveValue("agent-2");
    expect(screen.getByLabelText("Team manager")).toHaveValue("agent-2");
    fireEvent.change(screen.getByLabelText("Team lead"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("Team manager"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save hierarchy" }));

    await waitFor(() => expect(onHierarchySave).toHaveBeenCalledTimes(1));
    expect(onHierarchySave).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "agent-1",
        teamId: "verification",
        leadAgentId: null,
        managerAgentId: null,
      }),
    );

    const savedProfile = savedProfiles[0];
    if (!savedProfile) throw new Error("expected a hierarchy save payload");
    const persisted = normalizeOfficeHierarchyState({
      byAgentId: { [savedProfile.agentId]: savedProfile },
      teams: hierarchyState.teams.map((team) =>
        team.id === savedProfile.teamId
          ? {
              ...team,
              leadAgentId: savedProfile.leadAgentId ?? null,
              managerAgentId: savedProfile.managerAgentId ?? null,
            }
          : team,
      ),
    });
    const verificationTeam = persisted.teams.find(
      (team) => team.id === "verification",
    );
    expect(verificationTeam?.leadAgentId).toBeNull();
    expect(verificationTeam?.managerAgentId).toBeNull();
  });
});
