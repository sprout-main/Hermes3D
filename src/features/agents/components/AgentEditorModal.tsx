"use client";

import { useState } from "react";
import {
  Brain,
  ChevronLeft,
  ChevronRight,
  Database,
  FileText,
  HeartPulse,
  Network,
  Palette,
  Shield,
  Trash2,
  UserRound,
  Wrench,
  X,
} from "lucide-react";
import type { AgentState } from "@/features/agents/state/store";
import { AgentAvatarEditorPanel } from "@/features/agents/components/AgentAvatarEditorPanel";
import { AgentBrainPanel } from "@/features/agents/components/inspect/AgentBrainPanel";
import type { AgentAvatarProfile } from "@/lib/avatars/profile";
import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import type { AgentFileName } from "@/lib/agents/agentFiles";
import { AGENT_FILE_META } from "@/lib/agents/agentFiles";
import { renameGatewayAgent } from "@/lib/gateway/agentConfig";
import {
  DEFAULT_OFFICE_TEAMS,
  hierarchyFlagsForRole,
  profileForRole,
  type AgentHierarchyProfile,
  type OfficeHierarchyRole,
  type OfficeHierarchyState,
} from "@/lib/office/hierarchy";
import { suggestedDemoProfile } from "@/lib/office/departments";

export type AgentEditorSection = "avatar" | "hierarchy" | AgentFileName;

type AgentEditorModalProps = {
  open: boolean;
  client: GatewayClient | null;
  agents: AgentState[];
  agent: AgentState;
  initialSection?: AgentEditorSection;
  onClose: () => void;
  onAvatarSave: (agentId: string, profile: AgentAvatarProfile) => Promise<void> | void;
  onRename?: (agentId: string, name: string) => Promise<boolean>;
  onDelete?: (agentId: string) => Promise<void> | void;
  onNavigateAgent?: (agentId: string, section: AgentEditorSection) => void;
  hierarchyState?: OfficeHierarchyState | null;
  onHierarchySave?: (profile: AgentHierarchyProfile) => Promise<void> | void;
};

const menuButtonClassName =
  "flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-left transition-colors";

const editorSections: Array<{
  id: AgentEditorSection;
  label: string;
  hint: string;
  icon: typeof Palette;
}> = [
  {
    id: "IDENTITY.md",
    label: "Identity",
    hint: AGENT_FILE_META["IDENTITY.md"].hint,
    icon: FileText,
  },
  {
    id: "avatar",
    label: "Avatar",
    hint: "Office appearance.",
    icon: Palette,
  },
  {
    id: "hierarchy",
    label: "Hierarchy",
    hint: "Role, team, and reporting line.",
    icon: Network,
  },
  {
    id: "SOUL.md",
    label: "Soul",
    hint: AGENT_FILE_META["SOUL.md"].hint,
    icon: Brain,
  },
  {
    id: "AGENTS.md",
    label: "Agents",
    hint: AGENT_FILE_META["AGENTS.md"].hint,
    icon: Shield,
  },
  {
    id: "USER.md",
    label: "User",
    hint: AGENT_FILE_META["USER.md"].hint,
    icon: UserRound,
  },
  {
    id: "TOOLS.md",
    label: "Tools",
    hint: AGENT_FILE_META["TOOLS.md"].hint,
    icon: Wrench,
  },
  {
    id: "MEMORY.md",
    label: "Memory",
    hint: AGENT_FILE_META["MEMORY.md"].hint,
    icon: Database,
  },
  {
    id: "HEARTBEAT.md",
    label: "Heartbeat",
    hint: AGENT_FILE_META["HEARTBEAT.md"].hint,
    icon: HeartPulse,
  },
];

const HIERARCHY_ROLES: readonly OfficeHierarchyRole[] = [
  "owner",
  "executive",
  "manager",
  "lead",
  "member",
  "contractor",
  "intern",
];

const hierarchySelectClassName =
  "w-full rounded-md border border-border/50 bg-background/60 px-2.5 py-1.5 text-sm text-foreground";

/** Compact hierarchy assignment section: local draft, flags derived from role. */
const HierarchyAssignmentPanel = ({
  agent,
  agents,
  hierarchyState,
  onCancel,
  onSave,
}: {
  agent: AgentState;
  agents: AgentState[];
  hierarchyState: OfficeHierarchyState;
  onCancel: () => void;
  onSave: (profile: AgentHierarchyProfile) => Promise<void> | void;
}) => {
  const existingProfile = hierarchyState.byAgentId[agent.agentId] ?? null;
  const suggestedProfile = existingProfile
    ? null
    : suggestedDemoProfile(agent.agentId);
  const [role, setRole] = useState<OfficeHierarchyRole>(
    existingProfile?.role ?? suggestedProfile?.role ?? "member",
  );
  const [teamId, setTeamId] = useState(
    existingProfile?.teamId ?? suggestedProfile?.teamId ?? "",
  );
  const [reportsToAgentId, setReportsToAgentId] = useState(
    existingProfile?.reportsToAgentId ??
      suggestedProfile?.reportsToAgentId ??
      "",
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const flags = hierarchyFlagsForRole(role);
  const teams =
    hierarchyState.teams.length > 0 ? hierarchyState.teams : DEFAULT_OFFICE_TEAMS;
  const selectedTeam = teams.find((team) => team.id === teamId) ?? null;
  const [leadAgentId, setLeadAgentId] = useState(
    selectedTeam?.leadAgentId ?? "",
  );
  const [managerAgentId, setManagerAgentId] = useState(
    selectedTeam?.managerAgentId ?? "",
  );
  const flagRows: Array<{ label: string; value: boolean }> = [
    { label: "Delegate", value: flags.canDelegate },
    { label: "Review", value: flags.canReview },
    { label: "Approve", value: flags.canApprove },
    { label: "Call meetings", value: flags.canCallMeetings },
  ];

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const baseProfile = profileForRole(agent.agentId, role, {
        teamId: teamId || null,
        reportsToAgentId: reportsToAgentId || null,
        // Clearing the team clears the department too (CR2-13): never fall
        // back to a stale existing departmentId.
        departmentId: selectedTeam?.departmentId ?? null,
        ...(existingProfile?.model ? { model: existingProfile.model } : {}),
      });
      // Lead/manager ride the existing save payload (CR2-14).
      const profile = {
        ...baseProfile,
        leadAgentId: leadAgentId || null,
        managerAgentId: managerAgentId || null,
      } as AgentHierarchyProfile & {
        leadAgentId: string | null;
        managerAgentId: string | null;
      };
      await onSave(profile);
      onCancel();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to save hierarchy.",
      );
      setSaving(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        Hierarchy
      </div>
      <div className="mt-1 text-sm text-muted-foreground">
        Role, team, and reporting line for {agent.name}. Authority flags are
        derived from the role.
      </div>
      <div className="mt-5 grid max-w-md gap-4">
        <label className="grid gap-1.5" htmlFor="hierarchy-role">
          <span className="text-xs font-medium text-foreground">Role</span>
          <select
            id="hierarchy-role"
            className={hierarchySelectClassName}
            value={role}
            onChange={(event) =>
              setRole(event.target.value as OfficeHierarchyRole)
            }
          >
            {HIERARCHY_ROLES.map((roleOption) => (
              <option key={roleOption} value={roleOption}>
                {roleOption}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5" htmlFor="hierarchy-team">
          <span className="text-xs font-medium text-foreground">Team</span>
          <select
            id="hierarchy-team"
            className={hierarchySelectClassName}
            value={teamId}
            onChange={(event) => {
              const nextTeamId = event.target.value;
              setTeamId(nextTeamId);
              const nextTeam =
                teams.find((team) => team.id === nextTeamId) ?? null;
              setLeadAgentId(nextTeam?.leadAgentId ?? "");
              setManagerAgentId(nextTeam?.managerAgentId ?? "");
            }}
          >
            <option value="">None</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5" htmlFor="hierarchy-team-lead">
          <span className="text-xs font-medium text-foreground">Team lead</span>
          <select
            id="hierarchy-team-lead"
            className={hierarchySelectClassName}
            value={leadAgentId}
            onChange={(event) => setLeadAgentId(event.target.value)}
          >
            <option value="">None</option>
            {agents.map((entry) => (
              <option key={entry.agentId} value={entry.agentId}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5" htmlFor="hierarchy-team-manager">
          <span className="text-xs font-medium text-foreground">Team manager</span>
          <select
            id="hierarchy-team-manager"
            className={hierarchySelectClassName}
            value={managerAgentId}
            onChange={(event) => setManagerAgentId(event.target.value)}
          >
            <option value="">None</option>
            {agents.map((entry) => (
              <option key={entry.agentId} value={entry.agentId}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5" htmlFor="hierarchy-reports-to">
          <span className="text-xs font-medium text-foreground">Reports to</span>
          <select
            id="hierarchy-reports-to"
            className={hierarchySelectClassName}
            value={reportsToAgentId}
            onChange={(event) => setReportsToAgentId(event.target.value)}
          >
            <option value="">None</option>
            {agents
              .filter((entry) => entry.agentId !== agent.agentId)
              .map((entry) => (
                <option key={entry.agentId} value={entry.agentId}>
                  {entry.name}
                </option>
              ))}
          </select>
        </label>
        <div className="rounded-md border border-border/50 bg-background/40 px-3 py-2.5 text-xs text-muted-foreground">
          Model: {existingProfile?.model || "Firm model / server default"}
        </div>
        <div className="rounded-md border border-border/50 bg-background/40 px-3 py-2.5">
          <div className="text-xs font-medium text-foreground">
            Authority (derived from role)
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-1.5 text-xs text-muted-foreground">
            {flagRows.map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-2">
                <dt>{row.label}</dt>
                <dd className="font-medium text-foreground">
                  {row.value ? "Yes" : "No"}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Enforced for standups, approvals and spawn controls where a hierarchy profile is set. Chat delegation is not gated.
          </p>
        </div>
        {saveError ? (
          <div className="text-xs text-red-500">{saveError}</div>
        ) : null}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="rounded-md border border-primary/50 bg-primary/15 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-primary/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save hierarchy"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-md border border-border/50 bg-background/40 px-3 py-1.5 text-xs text-foreground transition-colors hover:border-border hover:bg-background/70 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

export const AgentEditorModal = ({
  open,
  client,
  agents,
  agent,
  initialSection = "avatar",
  onClose,
  onAvatarSave,
  onRename,
  onDelete,
  onNavigateAgent,
  hierarchyState = null,
  onHierarchySave,
}: AgentEditorModalProps) => {
  const [activeSection, setActiveSection] = useState<AgentEditorSection>(initialSection);
  const activeAgentIndex = agents.findIndex((entry) => entry.agentId === agent.agentId);
  const previousAgent =
    activeAgentIndex > 0 ? agents[activeAgentIndex - 1] : null;
  const nextAgent =
    activeAgentIndex >= 0 && activeAgentIndex < agents.length - 1
      ? agents[activeAgentIndex + 1]
      : null;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[145] flex items-center justify-center bg-background/88 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${agent.name}`}
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-7xl"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute -right-3 -top-3 z-20 inline-flex h-10 w-10 items-center justify-center rounded-full border border-border/50 bg-background/92 text-muted-foreground shadow-lg transition-colors hover:text-foreground"
          aria-label="Close agent editor"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="ui-panel flex h-[min(90vh,920px)] w-full overflow-hidden shadow-xs">
          <aside className="flex w-[240px] shrink-0 flex-col border-r border-border/50 bg-muted/20">
            <div className="border-b border-border/40 px-5 py-4">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Agent editor
              </div>
              <div className="mt-1 truncate text-lg font-semibold text-foreground">
                {agent.name}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Edit avatar and agent brain settings from the office.
              </div>
              {onNavigateAgent ? (
                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!previousAgent) return;
                      onNavigateAgent(previousAgent.agentId, activeSection);
                    }}
                    disabled={!previousAgent}
                    className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-background/40 px-2.5 py-1.5 text-xs text-foreground transition-colors hover:border-border hover:bg-background/70 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span>Previous</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!nextAgent) return;
                      onNavigateAgent(nextAgent.agentId, activeSection);
                    }}
                    disabled={!nextAgent}
                    className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-background/40 px-2.5 py-1.5 text-xs text-foreground transition-colors hover:border-border hover:bg-background/70 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span>Next</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : null}
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {editorSections.map((section) => {
                const Icon = section.icon;
                return (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => setActiveSection(section.id)}
                    className={`${menuButtonClassName} ${
                      activeSection === section.id
                        ? "border-primary/40 bg-primary/10 text-foreground"
                        : "border-border/45 bg-background/40 text-muted-foreground hover:border-border hover:text-foreground"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <div>
                      <div className="text-sm font-medium">{section.label}</div>
                      <div className="text-xs opacity-75">{section.hint}</div>
                    </div>
                  </button>
                );
              })}
            </div>
            {onDelete ? (
              <div className="border-t border-border/40 p-3">
                <button
                  type="button"
                  onClick={() => {
                    void onDelete(agent.agentId);
                  }}
                  className="flex w-full items-center gap-3 rounded-xl border border-red-500/40 bg-red-950/55 px-3 py-3 text-left text-red-100 transition-colors hover:border-red-300/65 hover:bg-red-900/75 hover:text-white"
                >
                  <Trash2 className="h-4 w-4" />
                  <div>
                    <div className="text-sm font-semibold text-inherit">Delete Agent</div>
                    <div className="text-xs text-red-100/85">
                      Remove this agent from Hermes3D and Hermes.
                    </div>
                  </div>
                </button>
              </div>
            ) : null}
          </aside>

          <section className="flex min-w-0 flex-1 flex-col">
            {activeSection === "hierarchy" ? (
              hierarchyState && onHierarchySave ? (
                <HierarchyAssignmentPanel
                  key={
                    agent.agentId +
                    ":" +
                    (hierarchyState.byAgentId[agent.agentId]
                      ? "explicit"
                      : "suggested")
                  }
                  agent={agent}
                  agents={agents}
                  hierarchyState={hierarchyState}
                  onCancel={onClose}
                  onSave={onHierarchySave}
                />
              ) : (
                <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
                  Hierarchy settings are unavailable for this agent.
                </div>
              )
            ) : activeSection === "avatar" ? (
              <AgentAvatarEditorPanel
                agentId={agent.agentId}
                agentName={agent.name}
                initialProfile={agent.avatarProfile}
                onCancel={onClose}
                onSave={(profile) => onAvatarSave(agent.agentId, profile)}
              />
            ) : client ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="border-b border-border/40 px-6 py-4">
                  <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    Agent file editor
                  </div>
                  <div className="mt-1 text-sm text-muted-foreground">
                    Edit one agent file at a time and save it through the gateway.
                  </div>
                </div>
                <div className="min-h-0 flex-1">
                  <AgentBrainPanel
                    client={client}
                    agents={agents}
                    selectedAgentId={agent.agentId}
                    activeSection={activeSection}
                    onCancel={onClose}
                    onRename={
                      onRename ??
                      (async (agentId, name) => {
                        if (!client) return false;
                        try {
                          await renameGatewayAgent({ client, agentId, name });
                          return true;
                        } catch {
                          return false;
                        }
                      })
                    }
                  />
                </div>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground">
                Connect to a gateway to edit brain files.
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
