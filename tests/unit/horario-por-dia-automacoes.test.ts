// Automações e IA respeitam o horário por dia da semana e os feriados (funcionamento da empresa), via core-rules e business-hours.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { isBusinessOpen, nextAllowedSend, type BusinessHours } from "@/lib/core-rules";
import { loadBusinessHours } from "@/lib/business-hours";

const TZ = "America/Sao_Paulo";
// 2026-10-01 quinta; 10-02 sexta; 10-03 sábado; 10-04 domingo; 10-05 segunda.
const at = (day: string, hhmm: string) => new Date(`2026-10-${day}T${hhmm}:00-03:00`);
const row = (weekday: number, over: Record<string, unknown> = {}) => ({ weekday, isOpen: true, open: "09:00", close: "18:00", bookFrom: null, bookUntil: null, ...over });
const SEMANA: BusinessHours = {
  days: [1, 2, 3, 4, 5, 6], open: "09:00", close: "18:00",
  weekly: [row(1), row(2), row(3), row(4), row(5), row(6, { open: "08:00", close: "13:00" }), row(0, { isOpen: false })],
};
const QUIET = { start: "21:00", end: "08:00" };

describe("isBusinessOpen com horário por dia", () => {
  it("sem horários por dia nem feriados: igual a antes (horário único)", () => {
    const uniform: BusinessHours = { days: [1, 2, 3, 4, 5], open: "09:00", close: "18:00" };
    expect(isBusinessOpen(at("01", "10:00"), TZ, uniform)).toBe(true);
    expect(isBusinessOpen(at("03", "10:00"), TZ, uniform)).toBe(false); // sábado fora dos dias
  });
  it("sábado tem horário próprio: aberto às 10:00, fechado às 14:00 (o resto da semana vai até 18:00)", () => {
    expect(isBusinessOpen(at("03", "10:00"), TZ, SEMANA)).toBe(true);
    expect(isBusinessOpen(at("03", "14:00"), TZ, SEMANA)).toBe(false);
    expect(isBusinessOpen(at("02", "14:00"), TZ, SEMANA)).toBe(true);
    expect(isBusinessOpen(at("03", "08:00"), TZ, SEMANA)).toBe(true); // sábado abre 08:00 (sexta só abre 09:00)
    expect(isBusinessOpen(at("02", "08:00"), TZ, SEMANA)).toBe(false);
  });
  it("domingo fechado nos horários por dia", () => {
    expect(isBusinessOpen(at("04", "10:00"), TZ, SEMANA)).toBe(false);
  });
  it("feriado fechado vence o horário da semana", () => {
    const feriado: BusinessHours = { ...SEMANA, exceptions: [{ day: "2026-10-02", kind: "fechado", label: "Recesso", open: null, close: null, bookFrom: null, bookUntil: null }] };
    expect(isBusinessOpen(at("02", "10:00"), TZ, feriado)).toBe(false);
    expect(isBusinessOpen(at("01", "10:00"), TZ, feriado)).toBe(true); // só aquela data
  });
  it("horário especial abre um domingo e encurta uma sexta", () => {
    const especial: BusinessHours = { ...SEMANA, exceptions: [
      { day: "2026-10-04", kind: "horario_especial", label: "Feira", open: "10:00", close: "14:00", bookFrom: null, bookUntil: null },
      { day: "2026-10-02", kind: "horario_especial", label: null, open: "09:00", close: "12:00", bookFrom: null, bookUntil: null },
    ] };
    expect(isBusinessOpen(at("04", "11:00"), TZ, especial)).toBe(true);
    expect(isBusinessOpen(at("02", "13:00"), TZ, especial)).toBe(false);
  });
  it("o funcionamento é o que vale (não a janela de agendamento): fora da janela, mas aberto, ainda pode mandar", () => {
    const gym: BusinessHours = { days: [4], open: "05:00", close: "23:00", weekly: [row(4, { open: "05:00", close: "23:00", bookFrom: "08:00", bookUntil: "20:00" }), row(5, { isOpen: false })] };
    expect(isBusinessOpen(at("01", "21:00"), TZ, gym)).toBe(true);
  });
  it("dia calculado no fuso da empresa, não em UTC: 22:00 de quinta em Brasília já é sexta em UTC", () => {
    // 2026-10-01 22:00-03:00 = 2026-10-02 01:00Z. Quinta vai até 18:00, então já está fechado; e não pode usar a regra de sexta.
    const semana: BusinessHours = { days: [4, 5], open: "09:00", close: "18:00", weekly: [row(4), row(5, { open: "00:00", close: "23:59" })] };
    expect(isBusinessOpen(at("01", "22:00"), TZ, semana)).toBe(false);
  });
});

describe("nextAllowedSend com horário por dia e feriado", () => {
  it("sexta à noite: adia para sábado 08:00, o horário do sábado (não 09:00 da semana)", () => {
    const next = nextAllowedSend(at("02", "18:30"), TZ, QUIET, SEMANA);
    expect(next.toISOString()).toBe(at("03", "08:00").toISOString());
  });
  it("sábado depois das 13:00: pula o domingo fechado e vai para segunda 09:00", () => {
    const next = nextAllowedSend(at("03", "13:30"), TZ, QUIET, SEMANA);
    // 13:30 -> segunda 09:00 são 43,5 h: cabe no teto de 48 h.
    expect(next.toISOString()).toBe(at("05", "09:00").toISOString());
  });
  it("sexta feriado: de quinta à noite vai direto a sábado 08:00", () => {
    const feriado: BusinessHours = { ...SEMANA, exceptions: [{ day: "2026-10-02", kind: "fechado", label: null, open: null, close: null, bookFrom: null, bookUntil: null }] };
    const next = nextAllowedSend(at("01", "18:30"), TZ, QUIET, feriado);
    expect(next.toISOString()).toBe(at("03", "08:00").toISOString());
  });
  it("o silêncio continua vencendo quando as duas regras conflitam", () => {
    const aberto24: BusinessHours = { days: [0, 1, 2, 3, 4, 5, 6], open: "00:00", close: "23:59", weekly: [0, 1, 2, 3, 4, 5, 6].map((d) => row(d, { open: "00:00", close: "23:59" })) };
    const next = nextAllowedSend(at("01", "22:00"), TZ, QUIET, aberto24);
    expect(next.toISOString()).toBe(at("02", "08:00").toISOString());
  });
});

// Banco de mentira para o carregador.
function fakeDb(data: Record<string, unknown[] | "erro">) {
  const calls: { table: string; filters: [string, unknown][] }[] = [];
  return {
    calls,
    db: {
      from: (table: string) => {
        const call = { table, filters: [] as [string, unknown][] };
        calls.push(call);
        const out = () => (data[table] === "erro" ? Promise.reject(new Error("falha")) : Promise.resolve({ data: data[table] ?? [] }));
        const chain: Record<string, unknown> = {};
        chain.select = () => chain;
        chain.eq = (k: string, v: unknown) => { call.filters.push([k, v]); return Object.assign(out(), { gte: chain.gte }); };
        chain.gte = (k: string, v: unknown) => { call.filters.push([k, v]); return { lte: (k2: string, v2: unknown) => { call.filters.push([k2, v2]); return out(); } }; };
        return chain;
      },
    },
  };
}
const settings = { booking_days: [1, 2, 3, 4, 5], booking_open: "09:00:00", booking_close: "18:00:00" };

describe("loadBusinessHours", () => {
  it("lê só da empresa e só as datas dos próximos dias; devolve o horário único + horários por dia + feriados", async () => {
    const { db, calls } = fakeDb({
      business_hours: [{ weekday: 6, is_open: true, open_time: "08:00:00", close_time: "13:00:00", book_from: null, book_until: null }],
      business_exceptions: [{ day: "2026-10-02", kind: "fechado", label: "Recesso", open_time: null, close_time: null, book_from: null, book_until: null }],
    });
    const now = new Date("2026-10-01T15:00:00Z");
    const b = await loadBusinessHours(db as never, "empresa-a", settings, now);
    expect(b).toMatchObject({ days: [1, 2, 3, 4, 5], open: "09:00:00", close: "18:00:00" });
    expect(b.weekly).toEqual([{ weekday: 6, isOpen: true, open: "08:00:00", close: "13:00:00", bookFrom: null, bookUntil: null }]);
    expect(b.exceptions).toMatchObject([{ day: "2026-10-02", kind: "fechado", label: "Recesso" }]);
    for (const c of calls) expect(c.filters).toContainEqual(["client_id", "empresa-a"]);
    expect(calls.find((c) => c.table === "business_exceptions")!.filters).toEqual(expect.arrayContaining([["day", "2026-09-30"], ["day", "2026-10-09"]]));
    // E o que ele devolve vira regra de verdade.
    expect(isBusinessOpen(at("03", "10:00"), TZ, b)).toBe(true);
    expect(isBusinessOpen(at("02", "10:00"), TZ, b)).toBe(false);
  });
  it("sem nada cadastrado, devolve o horário único (como antes)", async () => {
    const b = await loadBusinessHours(fakeDb({}).db as never, "empresa-a", settings);
    expect(b.weekly).toEqual([]);
    expect(b.exceptions).toEqual([]);
    expect(isBusinessOpen(at("01", "10:00"), TZ, b)).toBe(true);
    expect(isBusinessOpen(at("03", "10:00"), TZ, b)).toBe(false);
  });
  it("falha na leitura (ex.: tabela ainda sem migrar) cai no horário único, sem derrubar o envio", async () => {
    const b = await loadBusinessHours(fakeDb({ business_hours: "erro" }).db as never, "empresa-a", settings);
    expect(b).toEqual({ days: [1, 2, 3, 4, 5], open: "09:00:00", close: "18:00:00" });
    const sem = await loadBusinessHours({ from: () => { throw new Error("sem método"); } } as never, "empresa-a", settings);
    expect(sem.weekly).toBeUndefined();
  });
});
