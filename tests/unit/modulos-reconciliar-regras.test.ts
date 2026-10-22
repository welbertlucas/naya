// Reativação sem retroagir: o que volta para a fila e o que fica de fora (regras puras).
import { describe, expect, it } from "vitest";
import { canReconcile, kindLabel, planReconcile, type CancelledRun } from "@/lib/module-reconcile";

const NOW = Date.parse("2026-10-22T12:00:00Z");
const run = (id: string, due: string, o: Partial<CancelledRun> = {}): CancelledRun => ({ id, due_at: due, kind: "lembrete", automation_active: true, automation_archived: false, ...o });

describe("planReconcile", () => {
  it("sem tarefas canceladas não há nada a fazer", () => {
    expect(planReconcile([], NOW)).toEqual({ reopen: [], byKind: {}, pastDue: 0, inactive: 0, total: 0 });
  });
  it("volta só o que ainda está no futuro; o que já passou do horário não volta (nada é enviado em atraso)", () => {
    const p = planReconcile([run("a", "2026-10-22T12:00:01Z"), run("b", "2026-10-22T12:00:00Z"), run("c", "2026-10-21T08:00:00Z")], NOW);
    expect(p.reopen).toEqual(["a"]);
    expect(p.pastDue).toBe(2);
  });
  it("máquina desligada ou arquivada não volta, mesmo com o horário no futuro", () => {
    const p = planReconcile([run("a", "2026-12-01T00:00:00Z", { automation_active: false }), run("b", "2026-12-01T00:00:00Z", { automation_archived: true }), run("c", "2026-12-01T00:00:00Z")], NOW);
    expect(p.reopen).toEqual(["c"]);
    expect(p.inactive).toBe(2);
  });
  it("conta por tipo e o total fecha com as três partes", () => {
    const p = planReconcile([run("a", "2026-12-01T00:00:00Z"), run("b", "2026-12-02T00:00:00Z", { kind: "confirmacao" }), run("c", "2026-12-03T00:00:00Z", { kind: "confirmacao" }), run("d", "2026-01-01T00:00:00Z"), run("e", "2026-12-01T00:00:00Z", { automation_active: false })], NOW);
    expect(p.byKind).toEqual({ lembrete: 1, confirmacao: 2 });
    expect(p.reopen.length + p.pastDue + p.inactive).toBe(p.total);
  });
});

describe("canReconcile / kindLabel", () => {
  it("só reconcilia módulo ligado e dentro do vencimento", () => {
    expect(canReconcile({ status: "enabled", expired: false })).toBe(true);
    expect(canReconcile({ status: "disabled", expired: false })).toBe(false);
    expect(canReconcile({ status: "enabled", expired: true })).toBe(false);
  });
  it("tem nome em português para os tipos conhecidos e devolve o próprio tipo nos demais", () => {
    expect(kindLabel("lembrete")).toBe("Lembretes");
    expect(kindLabel("qualquer")).toBe("qualquer");
  });
});
