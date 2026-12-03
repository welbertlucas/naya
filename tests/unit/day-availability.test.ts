// Horários livres do dia por profissional (equipe): combina o que daySlots já calcula, sem regra nova de disponibilidade.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Slot = { time: string; professionalId: string | null; held: boolean };
let free: Record<string, Slot[]>; // chave "offeringId|professionalId"
const calls: string[] = [];
vi.mock("@/lib/booking", () => ({
  todayIso: () => "2026-11-09",
  daySlots: async (_cfg: unknown, o: string, _day: string, p: string | null) => { calls.push(`${o}|${p}`); return free[`${o}|${p}`] ?? []; },
}));

import { dayAvailability } from "@/lib/day-availability";

const pros = [{ id: "ana", name: "Ana" }, { id: "bia", name: "Bia" }];
const offerings = [{ id: "s1", name: "Limpeza", duration: 60 }, { id: "s2", name: "Massagem", duration: 30 }];
const cfg = (links: Record<string, string[]> = {}) => ({
  settings: { days: [1, 2, 3, 4, 5], open: "09:00", close: "18:00", step: 30, notice: 2, maxDays: 30 },
  offerings, professionals: pros,
  whoDoes: (o: string) => pros.filter((p) => !links[o] || links[o].includes(p.id)),
}) as never;
const ok = (time: string, p: string): Slot => ({ time, professionalId: p, held: false });

// "Hoje" é 09/11/2026 (todayIso acima) e o relógio fica parado no mesmo dia: a antecedência mínima usa Date.now(), e com o relógio
// de verdade os dias do teste (10/11/2026) passam a ficar no passado e o motivo vira "antecedência" em vez de "agenda cheia".
beforeEach(() => { free = {}; calls.length = 0; vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-09T12:00:00-03:00")); });
afterEach(() => { vi.useRealTimers(); });

describe("dayAvailability", () => {
  it("todos os serviços e todos os profissionais: uma linha por profissional, com os serviços que cabem em cada horário", async () => {
    free = { "s1|ana": [ok("09:00", "ana"), ok("10:00", "ana")], "s2|ana": [ok("09:00", "ana")], "s2|bia": [ok("11:00", "bia")] };
    const r = await dayAvailability(cfg(), "2026-11-10", "", "");
    expect(r.reason).toBeNull();
    expect(r.groups.map((g) => g.name)).toEqual(["Ana", "Bia"]);
    expect(r.groups[0].slots.map((s) => [s.time, s.offerings.map((o) => o.id)])).toEqual([["09:00", ["s1", "s2"]], ["10:00", ["s1"]]]);
    expect(r.groups[1].slots).toEqual([{ time: "11:00", offerings: [{ id: "s2", name: "Massagem" }] }]);
  });

  it("um serviço escolhido consulta só ele; um profissional escolhido, só ele", async () => {
    free = { "s1|ana": [ok("09:00", "ana")] };
    await dayAvailability(cfg(), "2026-11-10", "s1", "ana");
    expect(calls).toEqual(["s1|ana"]);
    calls.length = 0;
    await dayAvailability(cfg(), "2026-11-10", "s1", "");
    expect(calls.sort()).toEqual(["s1|ana", "s1|bia"]);
  });

  it("respeita quem faz cada serviço (vínculo) e ignora horários só segurados por outra pessoa", async () => {
    free = { "s1|ana": [{ time: "09:00", professionalId: null, held: true }, ok("10:00", "ana")] };
    const r = await dayAvailability(cfg({ s1: ["ana"] }), "2026-11-10", "s1", "");
    expect(calls).toEqual(["s1|ana"]);
    expect(r.groups[0].slots.map((s) => s.time)).toEqual(["10:00"]);
  });

  it("sem horário: dá o motivo do dia (igual para todos os serviços), não 'agenda cheia'", async () => {
    const sunday = await dayAvailability(cfg(), "2026-11-15", "", "");
    expect(sunday.groups).toEqual([]);
    expect(sunday.reason?.code).toBe("dia_fechado");
    expect((await dayAvailability(cfg(), "2026-11-08", "", "")).reason?.code).toBe("data_passada");
  });

  it("sem horário num dia de atendimento: agenda cheia; serviço sem profissional habilitado tem motivo próprio", async () => {
    expect((await dayAvailability(cfg(), "2026-11-10", "s1", "")).reason?.code).toBe("ocupado");
    expect((await dayAvailability(cfg(), "2026-11-10", "", "")).reason).toMatchObject({ code: "ocupado", message: expect.stringMatching(/ocupados/) });
    const none = { ...(cfg() as object), whoDoes: () => [] } as never;
    expect((await dayAvailability(none, "2026-11-10", "s1", "")).reason?.code).toBe("sem_profissional");
  });

  it("sem serviço agendável cadastrado, orienta o cadastro", async () => {
    const empty = { ...(cfg() as object), offerings: [] } as never;
    expect((await dayAvailability(empty, "2026-11-10", "", "")).reason?.message).toMatch(/Cadastre/);
  });
});
