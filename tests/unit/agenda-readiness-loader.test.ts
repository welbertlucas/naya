// O "Agenda pronta?" lê os cadastros da empresa certa e só dela: confere os filtros e o empacotamento, com um banco de mentira.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { loadReadinessInput, scheduleOf } from "@/lib/agenda-readiness";
import { ruleFor } from "@/lib/schedule-rules";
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
      chain.gte = (col: string, v: unknown) => { call.filters.push([`${col}>=`, v]); return chain; };
      chain.order = () => chain;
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
    expect(calls.map((c) => c.table).sort()).toEqual(["business_exceptions", "business_hours", "client_settings", "offerings", "professional_offerings", "professionals"]);
    for (const c of calls) expect(c.filters).toContainEqual(["client_id", "empresa-a"]);
    // Datas especiais: só de hoje em diante.
    expect(calls.find((c) => c.table === "business_exceptions")!.filters.some(([k]) => k === "day>=")).toBe(true);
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

  it("lê os horários por dia e entrega ao checklist", async () => {
    const { client } = fakeSupabase({
      client_settings: { booking_days: [1], booking_open: "09:00", booking_close: "18:00" },
      offerings: [{ id: "s1", name: "Corte", duration_min: 45 }], professionals: [{ id: "p1" }],
      business_hours: [{ weekday: 6, is_open: true, open_time: "08:00:00", close_time: "13:00:00", book_from: null, book_until: null }],
    });
    const input = await loadReadinessInput(client, "empresa-a");
    expect(input.settings?.weekly).toEqual([{ weekday: 6, isOpen: true, open: "08:00:00", close: "13:00:00", bookFrom: null, bookUntil: null }]);
    expect(agendaReadiness(input).items[0].detail).toBe("Sáb, 08:00 às 13:00.");
  });

  it("entrega os feriados cadastrados e monta a regra por dia", async () => {
    const { client } = fakeSupabase({
      client_settings: { booking_days: [1, 2, 3, 4, 5], booking_open: "09:00", booking_close: "18:00" },
      business_exceptions: [{ day: "2026-12-25", kind: "fechado", label: "Natal", open_time: null, close_time: null, book_from: null, book_until: null }],
    });
    const input = await loadReadinessInput(client, "empresa-a");
    const schedule = scheduleOf(input)!;
    expect(ruleFor(schedule, "2026-12-25")).toMatchObject({ isOpen: false, closedReason: "data_fechada", label: "Natal" });
    expect(ruleFor(schedule, "2026-12-24").isOpen).toBe(true);
    expect(scheduleOf({ ...input, settings: null })).toBeNull();
  });

  it("empresa sem cadastros: não pronta, sem erro", async () => {
    const { client } = fakeSupabase({ client_settings: { booking_days: [1], booking_open: "09:00", booking_close: "18:00" } });
    const input = await loadReadinessInput(client, "empresa-b");
    expect(agendaReadiness(input).ready).toBe(false);
    expect(await loadReadinessInput(fakeSupabase({}).client, "x")).toMatchObject({ settings: null, offerings: [], professionals: [] });
  });
});
