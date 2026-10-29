// Máquina "Ativos sem passagem" (H5 e H6): regras puras (quem entra, uma por ausência, ligar não manda para quem já estava ausente, intervalo entre mensagens, dias do passo).
import { describe, expect, it } from "vitest";
import { AUSENCIA, absentToday, ausenciaDays, ausenciaKey, ausenciaText, daysBetween, lastAccessOfKey, staggered, validAusenciaDays, type MemberRow } from "@/lib/evo/ausencia";

const NOW = new Date("2026-10-28T12:00:00Z");
const TODAY = "2026-10-28";
const m = (contactId: string, lastAccess: string | null, over: Partial<MemberRow> = {}): MemberRow => ({ contactId, active: true, lastAccess, updatedAt: "2026-10-27T10:00:00Z", ...over });
const run = (members: MemberRow[], o: Partial<{ days: number; since: string | null }> = {}) => absentToday(members, { today: TODAY, days: o.days ?? 14, since: o.since === undefined ? "2026-10-01" : o.since, now: NOW });

describe("quem entra", () => {
  it("só aluno ativo com a última passagem há N dias ou mais; o dia exato do limite entra, um dia antes não", () => {
    const r = run([m("a", "2026-10-14"), m("b", "2026-10-15"), m("c", "2026-10-01"), m("d", "2026-10-28")], { since: "2026-09-01" });
    expect(r.map((x) => x.contactId)).toEqual(["c", "a"]); // do mais antigo para o mais recente
    expect(r.find((x) => x.contactId === "a")).toMatchObject({ daysAway: 14, key: "ausencia:2026-10-14" });
  });
  it("inativo, sem passagem registrada ou sem situação não entram", () => {
    expect(run([m("a", "2026-09-01", { active: false }), m("b", null), m("c", "2026-09-01", { active: null })], { since: "2026-08-01" })).toEqual([]);
  });
  it("sem 'since' (a máquina nunca foi ligada) ninguém entra", () => {
    expect(run([m("a", "2026-09-01")], { since: null })).toEqual([]);
  });
  it("ligar a máquina não manda para quem já estava ausente: só entra quem completa os N dias depois do dia em que ela foi ligada", () => {
    // ligada em 20/10; limite de 14 dias: última passagem em 05/10 completaria 19/10 (antes de ligar: fora), 06/10 completaria 20/10 (no dia: dentro)
    const r = run([m("a", "2026-10-05"), m("b", "2026-10-06"), m("c", "2026-09-01")], { since: "2026-10-20" });
    expect(r.map((x) => x.contactId)).toEqual(["b"]);
  });
  it("trocar os dias muda o corte (3 a 90)", () => {
    expect(run([m("a", "2026-10-24")], { days: 3, since: "2026-10-01" }).map((x) => x.contactId)).toEqual(["a"]);
    expect(run([m("a", "2026-10-24")], { days: 14, since: "2026-10-01" })).toEqual([]);
  });
});

describe("uma mensagem por ausência", () => {
  it("a chave é a data da última passagem: a mesma ausência dá a mesma chave; depois de o aluno passar de novo, a chave muda", () => {
    expect(ausenciaKey("2026-10-14")).toBe("ausencia:2026-10-14");
    expect(run([m("a", "2026-10-01")])[0].key).toBe(run([m("a", "2026-10-01")])[0].key);
    expect(run([m("a", "2026-10-20")], { days: 3 })[0].key).toBe("ausencia:2026-10-20");
    expect(lastAccessOfKey("ausencia:2026-10-14")).toBe("2026-10-14");
    for (const ruim of [null, undefined, "", "ausencia:", "ausencia:2026-10", "outra:2026-10-14", "ausencia:2026-10-14x"]) expect(lastAccessOfKey(ruim), String(ruim)).toBeNull();
  });
  it("contato com duas linhas no espelho vale pela passagem mais recente das ativas (se uma passou há pouco, não está ausente)", () => {
    const since = { since: "2026-08-01" };
    expect(run([m("a", "2026-09-01"), m("a", "2026-10-26")], since)).toEqual([]);
    expect(run([m("a", "2026-09-01"), m("a", "2026-09-10")], since).map((x) => x.lastAccess)).toEqual(["2026-09-10"]);
    expect(run([m("a", "2026-09-01"), m("a", "2026-10-26", { active: false })], since).map((x) => x.lastAccess)).toEqual(["2026-09-01"]);
  });
  it("espelho que não foi atualizado há mais de 7 dias não vale (a passagem pode ser mais nova do que a que temos)", () => {
    expect(run([m("a", "2026-09-01", { updatedAt: "2026-10-10T10:00:00Z" })], { since: "2026-08-01" })).toEqual([]);
    expect(run([m("a", "2026-09-01", { updatedAt: "2026-10-22T10:00:00Z" })], { since: "2026-08-01" }).map((x) => x.contactId)).toEqual(["a"]);
    // uma linha velha e outra recente do mesmo contato: vale a recente
    expect(run([m("a", "2026-09-01", { updatedAt: "2026-10-01T10:00:00Z" }), m("a", "2026-09-05")], { since: "2026-08-01" }).map((x) => x.lastAccess)).toEqual(["2026-09-05"]);
  });
  it("no máximo 400 por rodada", () => {
    const many = Array.from({ length: 450 }, (_, i) => m(`c${String(i).padStart(3, "0")}`, "2026-09-01"));
    expect(run(many, { since: "2026-08-01" })).toHaveLength(AUSENCIA.maxPerRound);
  });
});

describe("intervalo, dias e texto do passo", () => {
  it("as execuções saem uma depois da outra, com 20 a 40 s entre elas", () => {
    const at = staggered(new Date("2026-10-28T12:00:00Z"), 4, () => 0);
    expect(at.map((d) => d.toISOString())).toEqual(["2026-10-28T12:00:00.000Z", "2026-10-28T12:00:20.000Z", "2026-10-28T12:00:40.000Z", "2026-10-28T12:01:00.000Z"]);
    const alto = staggered(new Date("2026-10-28T12:00:00Z"), 3, () => 1);
    expect(alto[1].getTime() - alto[0].getTime()).toBe(40_000);
    const real = staggered(new Date(0), 50);
    for (let i = 1; i < real.length; i++) {
      const gap = (real[i].getTime() - real[i - 1].getTime()) / 1000;
      expect(gap).toBeGreaterThanOrEqual(AUSENCIA.gapSecondsMin);
      expect(gap).toBeLessThanOrEqual(AUSENCIA.gapSecondsMax);
    }
    expect(staggered(new Date(0), 0)).toEqual([]);
  });
  it("os dias do passo vão de 3 a 90 e o padrão é 14; o texto vem do passo", () => {
    expect(ausenciaDays([{ text: "x", days: 3 }])).toBe(3);
    expect(ausenciaDays([{ text: "x", days: 90 }])).toBe(90);
    for (const ruim of [[{ days: 2 }], [{ days: 91 }], [{ days: "14" }], [{ days: 14.5 }], [{}], [], null, undefined]) expect(ausenciaDays(ruim)).toBe(14);
    expect(ausenciaText([{ text: "  Oi  ", days: 14 }])).toBe("Oi");
    expect(ausenciaText([])).toBe("");
    expect([2, 3, 90, 91, 14.5, NaN].map(validAusenciaDays)).toEqual([false, true, true, false, false, false]);
  });
  it("daysBetween conta dias de calendário, também na virada de mês e de ano", () => {
    expect(daysBetween("2026-10-14", "2026-10-28")).toBe(14);
    expect(daysBetween("2026-12-25", "2027-01-08")).toBe(14);
    expect(daysBetween("2026-10-28", "2026-10-14")).toBe(-14);
  });
});
