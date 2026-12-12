import { describe, expect, it } from "vitest";

const { handleMethod } = await import("../../server/demo-gateway-adapter.js");

describe("demo-gateway-adapter", () => {
  it("rejects_unsupported_cron_mutations", async () => {
    await expect(handleMethod("cron.add", {}, "1", () => {})).resolves.toMatchObject({
      type: "res",
      id: "1",
      ok: false,
      error: {
        code: "unsupported_method",
      },
    });

    await expect(handleMethod("cron.run", {}, "2", () => {})).resolves.toMatchObject({
      type: "res",
      id: "2",
      ok: false,
      error: {
        code: "unsupported_method",
      },
    });

    await expect(handleMethod("cron.remove", {}, "3", () => {})).resolves.toMatchObject({
      type: "res",
      id: "3",
      ok: false,
      error: {
        code: "unsupported_method",
      },
    });
  });

  it("rejects_fake_success_mutating_stubs_with_unsupported_method (CR2-21)", async () => {
    let seq = 10;
    for (const method of [
      "config.set",
      "config.patch",
      "exec.approvals.set",
      "exec.approval.resolve",
    ]) {
      seq += 1;
      await expect(handleMethod(method, {}, String(seq), () => {})).resolves.toMatchObject({
        type: "res",
        id: String(seq),
        ok: false,
        error: { code: "unsupported_method" },
      });
    }
  });

  it("still_serves_implemented_reads (CR2-21)", async () => {
    await expect(handleMethod("config.get", {}, "20", () => {})).resolves.toMatchObject({
      ok: true,
    });
    await expect(handleMethod("skills.status", {}, "21", () => {})).resolves.toMatchObject({
      ok: true,
    });
    await expect(handleMethod("exec.approvals.get", {}, "22", () => {})).resolves.toMatchObject({
      ok: true,
    });
  });

  it("handles_a_known_method_without_unsupported_method", async () => {
    const response = await handleMethod("agents.list", {}, "5", () => {});
    expect(response).toMatchObject({ type: "res", id: "5", ok: true });
    expect(
      (response as { error?: { code?: string } }).error?.code
    ).not.toBe("unsupported_method");
  });

  it("lists_original_agents_plus_five_department_leads", async () => {
    const response = await handleMethod("agents.list", {}, "6", () => {});
    const payload = (
      response as {
        payload: {
          defaultId: string;
          agents: Array<{
            id: string;
            name: string;
            role: string;
            title?: string;
            description?: string;
          }>;
        };
      }
    ).payload;
    expect(payload.defaultId).toBe("demo-orchestrator");
    expect(payload.agents).toHaveLength(8);
    expect(payload.agents.map((agent) => agent.id)).toEqual(
      expect.arrayContaining([
        "demo-orchestrator",
        "demo-researcher",
        "demo-builder",
        "demo-lead-strategy",
        "demo-lead-architecture",
        "demo-lead-agents",
        "demo-lead-experience",
        "demo-lead-verification",
      ])
    );
    const leads = payload.agents.filter((agent) =>
      agent.id.startsWith("demo-lead-")
    );
    expect(leads).toHaveLength(5);
    const expectedLeads: Record<string, { name: string; title: string }> =
      {
        "demo-lead-strategy": {
          name: "Sana (Strategy Lead)",
          title: "Strategy Lead",
        },
        "demo-lead-architecture": {
          name: "Mika (Lead Architect)",
          title: "Lead Architect",
        },
        "demo-lead-agents": {
          name: "Theo (Agents Lead)",
          title: "Agents Lead",
        },
        "demo-lead-experience": {
          name: "Lena (Experience Lead)",
          title: "Experience Lead",
        },
        "demo-lead-verification": {
          name: "Omar (Verification Lead)",
          title: "Verification Lead",
        },
      };
    for (const [leadId, expected] of Object.entries(expectedLeads)) {
      const lead = payload.agents.find((agent) => agent.id === leadId);
      expect(lead?.name).toBe(expected.name);
      expect(lead?.role).toBe(expected.title);
      expect(lead?.title).toBe(expected.title);
      expect(lead?.description).toContain(expected.title);
      expect(lead?.description?.startsWith(expected.title)).toBe(true);
    }
    const researcher = payload.agents.find(
      (agent) => agent.id === "demo-researcher"
    );
    expect(researcher?.name).toBe("Ivy (Researcher)");
    expect(researcher?.role).toBe("Researcher");
    expect(researcher?.title).toBe("Researcher");
    const builder = payload.agents.find((agent) => agent.id === "demo-builder");
    expect(builder?.name).toBe("Rune (Builder)");
    expect(builder?.role).toBe("Builder");
    expect(builder?.title).toBe("Builder");
    const orchestrator = payload.agents.find(
      (agent) => agent.id === "demo-orchestrator"
    );
    expect(orchestrator?.name).toBe("Avery (COO)");
    expect(orchestrator?.role).toBe("COO (Orchestrator)");
    expect(orchestrator?.title).toBe("COO (Orchestrator)");
  });

  it("creates_then_deletes_an_agent_via_agents_create (spawn path)", async () => {
    const created = await handleMethod(
      "agents.create",
      { name: "Spawn Probe", role: "Probe" },
      "7",
      () => {}
    );
    expect(created).toMatchObject({ ok: true });
    const agentId = (
      created as { payload: { agentId: string } }
    ).payload.agentId;
    expect(agentId).toMatch(/^spawn-probe-/);
    await expect(
      handleMethod("agents.delete", { agentId }, "8", () => {})
    ).resolves.toMatchObject({ ok: true });
    const listed = await handleMethod("agents.list", {}, "9", () => {});
    const agents = (
      listed as { payload: { agents: Array<{ id: string }> } }
    ).payload.agents;
    expect(agents.map((agent) => agent.id)).not.toContain(agentId);
    expect(agents).toHaveLength(8);
  });

  it("refreshes lead title and description on agents.update (CR4-16)", async () => {
    await handleMethod(
      "agents.update",
      { agentId: "demo-lead-strategy", role: "Custom Strategy Role" },
      "40",
      () => {}
    );
    let listed = await handleMethod("agents.list", {}, "41", () => {});
    let agents = (
      listed as { payload: { agents: Array<{ id: string; title?: string; description?: string }> } }
    ).payload.agents;
    let lead = agents.find((agent) => agent.id === "demo-lead-strategy");
    expect(lead?.title).toBe("Custom Strategy Role");
    expect(lead?.description).toContain("Custom Strategy Role");
    expect(lead?.description).toContain("strategy department (meeting_room)");

    await handleMethod(
      "agents.update",
      { agentId: "demo-lead-strategy", name: "Sana (Strategy Lead)", role: "Strategy Lead" },
      "42",
      () => {}
    );
    listed = await handleMethod("agents.list", {}, "43", () => {});
    agents = (
      listed as { payload: { agents: Array<{ id: string; title?: string; description?: string }> } }
    ).payload.agents;
    lead = agents.find((agent) => agent.id === "demo-lead-strategy");
    expect(lead?.title).toBe("Strategy Lead");
    expect(lead?.description).toBe(
      "Strategy Lead — strategy department (meeting_room) — priorities, roadmap, standups"
    );

    await handleMethod(
      "agents.update",
      { agentId: "demo-lead-architecture", name: "Mika (Lead Architect)", role: "" },
      "arch-1",
      () => {}
    );
    listed = await handleMethod("agents.list", {}, "arch-2", () => {});
    agents = (
      listed as { payload: { agents: Array<{ id: string; title?: string; description?: string }> } }
    ).payload.agents;
    lead = agents.find((agent) => agent.id === "demo-lead-architecture");
    expect(lead?.title).toBe("Lead Architect");
    expect(lead?.description).toBe(
      "Lead Architect — architecture department (server_room) — runtime, settings, trust boundary"
    );
    await handleMethod(
      "agents.update",
      {
        agentId: "demo-lead-architecture",
        name: "Mika (Lead Architect)",
        role: "Lead Architect",
      },
      "arch-3",
      () => {}
    );
  });

  it("sets title from role for non-lead agents on agents.update (CR4-16 / S7-07)", async () => {
    const created = await handleMethod(
      "agents.create",
      { name: "Probe Update", role: "Probe" },
      "44",
      () => {}
    );
    const agentId = (created as { payload: { agentId: string } }).payload.agentId;
    await handleMethod(
      "agents.update",
      { agentId, name: "Probe Renamed", role: "Probe Role" },
      "45",
      () => {}
    );
    const listed = await handleMethod("agents.list", {}, "46", () => {});
    const agents = (
      listed as { payload: { agents: Array<{ id: string; name: string; title?: string; description?: string }> } }
    ).payload.agents;
    const probe = agents.find((agent) => agent.id === agentId);
    expect(probe?.name).toBe("Probe Renamed");
    expect(probe?.title).toBe("Probe Role");
    expect(probe?.description).toBeUndefined();
    await handleMethod("agents.delete", { agentId }, "47", () => {});
  });

  it("preserves Builder/Researcher titles on rename-only updates and sets title from a new role (S7-07)", async () => {
    type ListedAgent = { id: string; name: string; role: string; title?: string };
    const readAgent = async (id: string, agentId: string) => {
      const listed = await handleMethod("agents.list", {}, id, () => {});
      const agents = (
        listed as { payload: { agents: ListedAgent[] } }
      ).payload.agents;
      return agents.find((agent) => agent.id === agentId);
    };

    await handleMethod(
      "agents.update",
      { agentId: "demo-builder", name: "Rune Renamed" },
      "b-1",
      () => {}
    );
    let builder = await readAgent("b-2", "demo-builder");
    expect(builder?.name).toBe("Rune Renamed");
    expect(builder?.role).toBe("Builder");
    expect(builder?.title).toBe("Builder");

    await handleMethod(
      "agents.update",
      { agentId: "demo-builder", role: "Rosewood" },
      "b-3",
      () => {}
    );
    builder = await readAgent("b-4", "demo-builder");
    expect(builder?.role).toBe("Rosewood");
    expect(builder?.title).toBe("Rosewood");

    await handleMethod(
      "agents.update",
      { agentId: "demo-builder", name: "Rune (Builder)", role: "Builder" },
      "b-5",
      () => {}
    );
    builder = await readAgent("b-6", "demo-builder");
    expect(builder?.name).toBe("Rune (Builder)");
    expect(builder?.title).toBe("Builder");

    await handleMethod(
      "agents.update",
      { agentId: "demo-researcher", name: "Ivy Renamed" },
      "r-1",
      () => {}
    );
    const researcher = await readAgent("r-2", "demo-researcher");
    expect(researcher?.name).toBe("Ivy Renamed");
    expect(researcher?.title).toBe("Researcher");
    await handleMethod(
      "agents.update",
      { agentId: "demo-researcher", name: "Ivy (Researcher)" },
      "r-3",
      () => {}
    );
  });

  it("preserves_coo_orchestrator_title_on_update_and_follows_non_orchestrator_role", async () => {
    const readOrchestrator = async (id: string) => {
      const listed = await handleMethod("agents.list", {}, id, () => {});
      const payload = (
        listed as {
          payload: {
            defaultId: string;
            agents: Array<{
              id: string;
              name: string;
              role: string;
              title?: string;
            }>;
          };
        }
      ).payload;
      return {
        defaultId: payload.defaultId,
        orchestrator: payload.agents.find(
          (agent) => agent.id === "demo-orchestrator"
        ),
      };
    };

    await handleMethod(
      "agents.update",
      { agentId: "demo-orchestrator", name: "Avery Renamed" },
      "50",
      () => {}
    );
    let result = await readOrchestrator("51");
    expect(result.defaultId).toBe("demo-orchestrator");
    expect(result.orchestrator?.name).toBe("Avery Renamed");
    expect(result.orchestrator?.role).toBe("COO (Orchestrator)");
    expect(result.orchestrator?.title).toBe("COO (Orchestrator)");

    await handleMethod(
      "agents.update",
      { agentId: "demo-orchestrator", role: "Orchestrator" },
      "52",
      () => {}
    );
    result = await readOrchestrator("53");
    expect(result.orchestrator?.role).toBe("Orchestrator");
    expect(result.orchestrator?.title).toBe("COO (Orchestrator)");

    await handleMethod(
      "agents.update",
      { agentId: "demo-orchestrator", role: "Acting Lead" },
      "54",
      () => {}
    );
    result = await readOrchestrator("55");
    expect(result.orchestrator?.role).toBe("Acting Lead");
    expect(result.orchestrator?.title).toBe("Acting Lead");

    await handleMethod(
      "agents.update",
      {
        agentId: "demo-orchestrator",
        name: "Avery (COO)",
        role: "COO (Orchestrator)",
      },
      "56",
      () => {}
    );
    result = await readOrchestrator("57");
    expect(result.orchestrator?.name).toBe("Avery (COO)");
    expect(result.orchestrator?.role).toBe("COO (Orchestrator)");
    expect(result.orchestrator?.title).toBe("COO (Orchestrator)");
  });

  it("routes_main_session_chat_to_the_coo_orchestrator", async () => {
    type ChatFrame = {
      payload?: { state?: string; message?: { content?: string } };
    };
    const events: ChatFrame[] = [];
    await handleMethod(
      "chat.send",
      { sessionKey: "agent:demo-orchestrator:main", message: "hello" },
      "60",
      (frame: ChatFrame) => {
        events.push(frame);
      }
    );
    for (
      let attempt = 0;
      attempt < 100 &&
      !events.some((event) => event.payload?.state === "final");
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const finalContent = events.find(
      (event) => event.payload?.state === "final"
    )?.payload?.message?.content;
    expect(finalContent).toContain(
      "Avery (COO) here. Demo office is live and the team is synced."
    );
    expect(finalContent).toContain("I can coordinate the room");
    expect(finalContent).not.toContain("checking in from");
    const history = await handleMethod(
      "chat.history",
      { sessionKey: "agent:demo-orchestrator:main" },
      "61",
      () => {}
    );
    const messages = (
      history as {
        payload: { messages: Array<{ role: string; content: string }> };
      }
    ).payload.messages;
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: "assistant" }),
      ])
    );
  });

  it("rejects_unknown_methods_with_unsupported_method", async () => {
    await expect(
      handleMethod("no.such.method", {}, "4", () => {})
    ).resolves.toMatchObject({
      type: "res",
      id: "4",
      ok: false,
      error: {
        code: "unsupported_method",
      },
    });
  });
});
