// O "Agenda pronta?" lê os cadastros da empresa certa e só dela: confere os filtros e o empacotamento, com um banco de mentira.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { loadReadinessInput } from "@/lib/agenda-readiness";
import { agendaReadiness } from "@/lib/agenda-ui";

type Call = { table: string; filters: [string, unknown][] };

function fakeSupabase(data: Record<string, unknown>) {
  const calls: Call[] = [];
  const client = {
    from: (table: string) => {
      const call: Call = { table, filters: [] };
      calls.push(call);
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (col: string, v: unknown) => { call.filters.push([col, v]); return chain; };
      chain.maybeSingle = async () => ({ data: data[table] ?? null });
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: data[table] ?? [] });
      return chain;
    },
  };
  return { client: client as never, calls };
}

describe("loadReadinessInput", () => {
  it("filtra tudo pela empresa e lê só serviços ativos e agendáveis e profissionais ativos", async () => {
    const { client, calls } = fakeSupabase({});
    await loadReadinessInput(client, "empresa-a");
    expect(calls.map((c) => c.table).sort()).toEqual(["client_settings", "offerings", "professional_offerings", "professionals"]);
    for (const c of calls) expect(c.filters).toContainEqual(["client_id", "empresa-a"]);
    expect(calls.find((c) => c.table === "offerings")!.filters).toEqual(expect.arrayContaining([["active", true], ["bookable", true]]));
    expect(calls.find((c) => c.table === "professionals")!.filters).toContainEqual(["active", true]);
  });

  it("monta a entrada do checklist; um serviço e um profissional deixam a agenda pronta", async () => {
    const { client } = fakeSupabase({
      client_settings: { booking_enabled: false, booking_needs_approval: true, booking_days: [1, 2, 3], booking_open: "09:00:00", booking_close: "18:00:00" },
      offerings: [{ id: "s1", name: "Corte", duration_min: 45 }],
      professionals: [{ id: "p1" }],
      professional_offerings: [],
    });
    const input = await loadReadinessInput(client, "empresa-a");
    expect(input.settings).toMatchObject({ open: "09:00", close: "18:00", days: [1, 2, 3], bookingEnabled: false });
    expect(input.offerings).toEqual([{ id: "s1", name: "Corte", durationMin: 45 }]);
    expect(agendaReadiness(input).ready).toBe(true);
  });

  it("empresa sem cadastros: não pronta, sem erro", async () => {
    const { client } = fakeSupabase({ client_settings: { booking_days: [1], booking_open: "09:00", booking_close: "18:00" } });
    const input = await loadReadinessInput(client, "empresa-b");
    expect(agendaReadiness(input).ready).toBe(false);
    expect(await loadReadinessInput(fakeSupabase({}).client, "x")).toMatchObject({ settings: null, offerings: [], professionals: [] });
  });
});
