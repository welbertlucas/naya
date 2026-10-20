// Disponibilidade com horários por dia, janela de agendamento e datas especiais (booking.ts de verdade, banco simulado).
// Relógio fixo: segunda-feira 2026-11-09 09:00 em Brasília.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Tables = Record<string, unknown>;
let tables: Tables;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "in", "lt", "gt", "gte", "order"]) chain[m] = () => chain;
      chain.maybeSingle = async () => ({ data: tables[table] ?? null });
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: tables[table] ?? [] });
      return chain;
    },
  }),
}));

import { bookingConfig, daySlots, openDays } from "@/lib/booking";

const base = (): Tables => ({
  clients: { id: "c1", slug: "a", name: "A", phone: null },
  client_settings: { booking_enabled: true, booking_days: [1, 2, 3, 4, 5], booking_open: "09:00:00", booking_close: "18:00:00", booking_step: 60, booking_notice_hours: 0, booking_max_days: 30 },
  offerings: [{ id: "s1", name: "Corte", description: null, duration_min: 60, price: 50, promo_price: null, promo_until: null }],
  professionals: [{ id: "p1", name: "Ana", role: null }],
  professional_offerings: [], business_hours: [], business_exceptions: [], appointments: [], booking_holds: [],
});
const week = (over: Record<number, Partial<Record<string, unknown>>> = {}) => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday, is_open: weekday >= 1 && weekday <= 5, open_time: "09:00:00", close_time: "18:00:00", book_from: null, book_until: null, ...over[weekday],
}));
const times = async (day: string) => {
  const cfg = (await bookingConfig("a"))!;
  return (await daySlots(cfg, "s1", day, null, null)).map((s) => s.time);
};

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-09T12:00:00Z")); tables = base(); });
afterEach(() => vi.useRealTimers());

describe("sem horários por dia: como sempre foi", () => {
  it("horário único: dias atendidos com as mesmas horas; sábado e domingo fechados", async () => {
    expect(await times("2026-11-10")).toEqual(["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00"]);
    expect(await times("2026-11-14")).toEqual([]);
    const days = openDays((await bookingConfig("a"))!, 7);
    expect(days).toEqual(["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-16", "2026-11-17"]);
  });
});

describe("horários por dia da semana", () => {
  it("sábado com horário próprio e domingo fechado", async () => {
    tables.business_hours = week({ 6: { is_open: true, open_time: "08:00:00", close_time: "13:00:00" } });
    expect(await times("2026-11-14")).toEqual(["08:00", "09:00", "10:00", "11:00", "12:00"]);
    expect(await times("2026-11-15")).toEqual([]);
    expect(await times("2026-11-10")).toHaveLength(9);
    expect(openDays((await bookingConfig("a"))!, 8)).toContain("2026-11-14");
  });

  it("funcionamento 05:00-23:00, mas agenda só das 08:00 às 20:00", async () => {
    tables.business_hours = week({ 2: { open_time: "05:00:00", close_time: "23:00:00", book_from: "08:00:00", book_until: "20:00:00" } });
    const t = await times("2026-11-10");
    expect(t[0]).toBe("08:00");
    expect(t[t.length - 1]).toBe("19:00");
    expect(t).not.toContain("05:00");
    expect(t).not.toContain("21:00");
  });

  it("com horários por dia, um dia sem linha (ou fechado) não cai no horário único", async () => {
    tables.business_hours = [{ weekday: 1, is_open: true, open_time: "09:00:00", close_time: "12:00:00", book_from: null, book_until: null }];
    expect(await times("2026-11-09")).toEqual(["09:00", "10:00", "11:00"]); // segunda tem horário próprio
    expect(await times("2026-11-10")).toEqual([]); // terça não tem linha: fechada, mesmo estando no horário único
    expect(openDays((await bookingConfig("a"))!, 5)).toEqual(["2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"].filter((d) => d <= "2026-12-09"));
  });
});

describe("feriados e datas especiais", () => {
  it("data fechada some do calendário e não tem horário; os outros dias seguem", async () => {
    tables.business_exceptions = [{ day: "2026-11-17", kind: "fechado", label: "Feriado municipal", open_time: null, close_time: null, book_from: null, book_until: null }];
    expect(await times("2026-11-17")).toEqual([]);
    expect(openDays((await bookingConfig("a"))!, 10)).not.toContain("2026-11-17");
    expect(await times("2026-11-18")).toHaveLength(9);
  });

  it("horário especial abre uma data que normalmente não atende, só naquela data", async () => {
    tables.business_exceptions = [{ day: "2026-11-15", kind: "horario_especial", label: "Feira", open_time: "10:00:00", close_time: "13:00:00", book_from: null, book_until: null }];
    expect(await times("2026-11-15")).toEqual(["10:00", "11:00", "12:00"]);
    expect(await times("2026-11-22")).toEqual([]);
  });

  it("horário especial encurta um dia útil (véspera de feriado)", async () => {
    tables.business_exceptions = [{ day: "2026-11-10", kind: "horario_especial", label: null, open_time: "09:00:00", close_time: "12:00:00", book_from: null, book_until: null }];
    expect(await times("2026-11-10")).toEqual(["09:00", "10:00", "11:00"]);
  });

  it("data especial vence o horário da semana", async () => {
    tables.business_hours = week({ 2: { open_time: "05:00:00", close_time: "23:00:00", book_from: "08:00:00", book_until: "20:00:00" } });
    tables.business_exceptions = [{ day: "2026-11-10", kind: "fechado", label: null, open_time: null, close_time: null, book_from: null, book_until: null }];
    expect(await times("2026-11-10")).toEqual([]);
  });
});
