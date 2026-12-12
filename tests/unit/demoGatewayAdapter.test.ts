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
    for (const lead of leads) {
      const department = lead.id.slice("demo-lead-".length);
      const label =
        department.charAt(0).toUpperCase() + department.slice(1) + " Lead";
      expect(lead.name).toBe(label);
      expect(lead.role).toBe(label);
      expect(lead.title).toBe(label);
      expect(lead.description).toContain(label);
    }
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
      { agentId: "demo-lead-strategy", name: "Strategy Lead", role: "Strategy Lead" },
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
  });

  it("clears stale title and description for non-lead agents on agents.update (CR4-16)", async () => {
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
    expect(probe?.title).toBeUndefined();
    expect(probe?.description).toBeUndefined();
    await handleMethod("agents.delete", { agentId }, "47", () => {});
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
