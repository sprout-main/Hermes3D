import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AgentState } from "@/features/agents/state/store";
import { AgentChatPanel } from "@/features/agents/components/AgentChatPanel";
import type { PendingExecApproval } from "@/features/agents/approvals/types";
import {
  profileForRole,
  type OfficeHierarchyRole,
  type OfficeHierarchyState,
} from "@/lib/office/hierarchy";

const createAgent = (): AgentState => ({
  agentId: "agent-1",
  name: "Agent One",
  sessionKey: "agent:agent-1:studio:test-session",
  status: "idle",
  sessionCreated: true,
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
  sessionSettingsSynced: true,
  historyLoadedAt: null,
  historyFetchLimit: null,
  historyFetchedCount: null,
  historyMaybeTruncated: false,
  toolCallingEnabled: true,
  showThinkingTraces: true,
  model: "openai/gpt-5",
  thinkingLevel: "medium",
  avatarSeed: "seed-1",
  avatarUrl: null,
});

const createApproval = (
  overrides?: Partial<PendingExecApproval>,
): PendingExecApproval => ({
  id: "approval-1",
  agentId: "agent-1",
  sessionKey: "agent:agent-1:main",
  command: "npm run test",
  cwd: "/repo",
  host: "gateway",
  security: "allowlist",
  ask: "always",
  resolvedPath: "/bin/npm",
  createdAtMs: 1,
  expiresAtMs: 1_700_000_000_000,
  resolving: false,
  error: null,
  ...overrides,
});

const hierarchyStateForEntries = (
  entries: ReadonlyArray<readonly [string, OfficeHierarchyRole]>,
): OfficeHierarchyState => ({
  byAgentId: Object.fromEntries(
    entries.map(([agentId, role]) => [agentId, profileForRole(agentId, role)]),
  ),
  teams: [],
});

const hierarchyStateFor = (
  agentId: string,
  role: OfficeHierarchyRole,
): OfficeHierarchyState => hierarchyStateForEntries([[agentId, role]]);

type RenderPanelOptions = {
  hierarchyState?: OfficeHierarchyState | null;
  hierarchyLoaded?: boolean;
  approvalOverrides?: Partial<PendingExecApproval>;
};

const renderPanel = (options: RenderPanelOptions = {}) => {
  const onResolveExecApproval = vi.fn();
  render(
    createElement(AgentChatPanel, {
      agent: createAgent(),
      isSelected: true,
      canSend: true,
      models: [],
      stopBusy: false,
      onLoadMoreHistory: vi.fn(),
      onOpenSettings: vi.fn(),
      onModelChange: vi.fn(),
      onThinkingChange: vi.fn(),
      onDraftChange: vi.fn(),
      onSend: vi.fn(),
      onStopRun: vi.fn(),
      onAvatarShuffle: vi.fn(),
      pendingExecApprovals: [createApproval(options.approvalOverrides)],
      onResolveExecApproval,
      hierarchyState: options.hierarchyState,
      hierarchyLoaded: options.hierarchyLoaded,
    }),
  );
  return onResolveExecApproval;
};

const allowButtons = () => [
  screen.getByRole("button", { name: "Allow once for exec approval approval-1" }),
  screen.getByRole("button", { name: "Always allow for exec approval approval-1" }),
];

const denyButton = () =>
  screen.getByRole("button", { name: "Deny exec approval approval-1" });

const expectAllowDisabledDenyEnabled = () => {
  for (const button of allowButtons()) {
    expect(button).toBeDisabled();
  }
  // CR3-09: Deny is exempt from hierarchy gating (deny is not approving).
  expect(denyButton()).not.toBeDisabled();
};

const expectAllEnabled = () => {
  for (const button of allowButtons()) {
    expect(button).not.toBeDisabled();
  }
  expect(denyButton()).not.toBeDisabled();
};

describe("AgentChatPanel hierarchy canApprove gate", () => {
  afterEach(() => {
    cleanup();
  });

  it("disables allow actions (not Deny) and shows the note when the approval agent profile cannot approve", () => {
    const state = hierarchyStateFor("agent-1", "member");
    expect(state.byAgentId["agent-1"]?.canApprove).toBe(false);

    const onResolveExecApproval = renderPanel({ hierarchyState: state });

    expectAllowDisabledDenyEnabled();
    expect(screen.getByText("Approvals disabled by hierarchy role")).toBeInTheDocument();
    expect(screen.getByTestId("exec-approval-hierarchy-note")).toBeInTheDocument();

    fireEvent.click(denyButton());
    expect(onResolveExecApproval).toHaveBeenCalledWith("approval-1", "deny");
  });

  it("keeps approval actions enabled when the approval agent profile can approve", () => {
    const state = hierarchyStateFor("agent-1", "owner");
    expect(state.byAgentId["agent-1"]?.canApprove).toBe(true);

    const onResolveExecApproval = renderPanel({ hierarchyState: state });

    expectAllEnabled();
    expect(screen.queryByText("Approvals disabled by hierarchy role")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Allow once for exec approval approval-1" }),
    );
    expect(onResolveExecApproval).toHaveBeenCalledWith("approval-1", "allow-once");
  });

  it("CR3-01: gates per card by approval.agentId, not the panel agent (panel can approve, approval agent cannot)", () => {
    const state = hierarchyStateForEntries([
      ["agent-1", "owner"],
      ["agent-2", "member"],
    ]);
    expect(state.byAgentId["agent-1"]?.canApprove).toBe(true);
    expect(state.byAgentId["agent-2"]?.canApprove).toBe(false);

    renderPanel({
      hierarchyState: state,
      approvalOverrides: { agentId: "agent-2" },
    });

    expectAllowDisabledDenyEnabled();
    expect(screen.getByText("Approvals disabled by hierarchy role")).toBeInTheDocument();
  });

  it("CR3-01 inverse: panel agent cannot approve but approval agent can -> card enabled", () => {
    const state = hierarchyStateForEntries([
      ["agent-1", "member"],
      ["agent-2", "owner"],
    ]);
    expect(state.byAgentId["agent-1"]?.canApprove).toBe(false);
    expect(state.byAgentId["agent-2"]?.canApprove).toBe(true);

    const onResolveExecApproval = renderPanel({
      hierarchyState: state,
      approvalOverrides: { agentId: "agent-2" },
    });

    expectAllEnabled();
    expect(screen.queryByText("Approvals disabled by hierarchy role")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Always allow for exec approval approval-1" }),
    );
    expect(onResolveExecApproval).toHaveBeenCalledWith("approval-1", "allow-always");
  });

  it("falls back to the panel agentId when approval.agentId is null", () => {
    const state = hierarchyStateFor("agent-1", "member");

    renderPanel({
      hierarchyState: state,
      approvalOverrides: { agentId: null },
    });

    expectAllowDisabledDenyEnabled();
  });

  it("keeps approval actions enabled when hierarchyState is undefined (legacy, feature off)", () => {
    renderPanel({ hierarchyState: undefined });

    expectAllEnabled();
    expect(screen.queryByText("Approvals disabled by hierarchy role")).not.toBeInTheDocument();
  });

  it("keeps approval actions enabled when hierarchyState is null and hierarchyLoaded is absent", () => {
    renderPanel({ hierarchyState: null });

    expectAllEnabled();
    expect(screen.queryByText("Approvals disabled by hierarchy role")).not.toBeInTheDocument();
  });

  it("CR3-02: hierarchyLoaded=false explicitly passed is fail-closed with the loading note (Deny exempt)", () => {
    const onResolveExecApproval = renderPanel({
      hierarchyState: null,
      hierarchyLoaded: false,
    });

    expectAllowDisabledDenyEnabled();
    expect(
      screen.getByTestId("exec-approval-hierarchy-note"),
    ).toHaveTextContent("Hierarchy loading - approvals unavailable");

    fireEvent.click(denyButton());
    expect(onResolveExecApproval).toHaveBeenCalledWith("approval-1", "deny");
  });

  it("CR3-02: hierarchyLoaded=false stays fail-closed even when a state is present", () => {
    renderPanel({
      hierarchyState: hierarchyStateFor("agent-1", "owner"),
      hierarchyLoaded: false,
    });

    expectAllowDisabledDenyEnabled();
    expect(
      screen.getByTestId("exec-approval-hierarchy-note"),
    ).toHaveTextContent("Hierarchy loading - approvals unavailable");
  });

  it("CR3-02: hierarchyLoaded=true + profile canApprove=false disables allow actions with the role note", () => {
    renderPanel({
      hierarchyState: hierarchyStateFor("agent-1", "member"),
      hierarchyLoaded: true,
    });

    expectAllowDisabledDenyEnabled();
    expect(screen.getByText("Approvals disabled by hierarchy role")).toBeInTheDocument();
  });

  it("keeps approval actions enabled when only another agent has a non-approving profile", () => {
    const state = hierarchyStateFor("agent-2", "member");
    expect(state.byAgentId["agent-2"]?.canApprove).toBe(false);

    renderPanel({ hierarchyState: state });

    expectAllEnabled();
    expect(screen.queryByText("Approvals disabled by hierarchy role")).not.toBeInTheDocument();
  });
});
