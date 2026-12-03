// Interruptor de módulos no Painel Naya: regras puras (estado exibido, ligar/desligar com dependências, vencimento, aviso).
import { describe, expect, it } from "vitest";
import { checkEnforcementChange, checkToggle, disableWarning, ENFORCEMENT_MODES, EVENT_LABEL, isEnforcement, moduleViews, parseValidUntil, validUntilDay } from "@/lib/module-admin";
import { MODULE_KEYS, type ModuleKey } from "@/lib/modules";

const NOW = Date.parse("2026-10-22T12:00:00Z");
const on = new Set<ModuleKey>(["agenda"]);

describe("moduleViews", () => {
  it("sem linha, o módulo está ativo (linha ausente = habilitado)", () => {
    const [v] = moduleViews([], NOW);
    expect(v).toMatchObject({ key: "agenda", status: "enabled", validUntil: null, expired: false, effective: "ativo" });
  });
  it("desabilitado aparece como desligado, mesmo com vencimento no futuro", () => {
    const [v] = moduleViews([{ module_key: "agenda", status: "disabled", valid_until: "2027-01-01T00:00:00Z" }], NOW);
    expect(v.effective).toBe("desligado");
    expect(v.expired).toBe(false);
  });
  it("vencido (valid_until <= agora, sem tolerância) aparece como vencido; no futuro continua ativo", () => {
    expect(moduleViews([{ module_key: "agenda", status: "enabled", valid_until: "2026-10-22T12:00:00Z" }], NOW)[0].effective).toBe("vencido");
    expect(moduleViews([{ module_key: "agenda", status: "enabled", valid_until: "2026-10-22T12:00:01Z" }], NOW)[0].effective).toBe("ativo");
  });
  it("ignora linhas de módulos que o código não conhece", () => {
    expect(moduleViews([{ module_key: "outro", status: "disabled", valid_until: null }], NOW).map((v) => v.key)).toEqual([...MODULE_KEYS]);
  });
});

describe("checkToggle", () => {
  it("a Agenda não depende de nada: ligar e desligar são livres e sem cascata", () => {
    expect(checkToggle("agenda", true, new Set())).toEqual({ ok: true, cascade: [] });
    expect(checkToggle("agenda", false, on)).toEqual({ ok: true, cascade: [] });
  });
});

describe("parseValidUntil", () => {
  it("vazio = sem vencimento", () => {
    expect(parseValidUntil("")).toEqual({ ok: true, value: null });
    expect(parseValidUntil("  ")).toEqual({ ok: true, value: null });
  });
  it("a data vale até o fim do dia em Brasília", () => {
    expect(parseValidUntil("2026-12-31")).toEqual({ ok: true, value: "2026-12-31T23:59:59-03:00" });
    expect(Date.parse("2026-12-31T23:59:59-03:00")).toBe(Date.parse("2027-01-01T02:59:59Z"));
  });
  it("rejeita formato errado e datas que não existem", () => {
    for (const bad of ["31/12/2026", "2026-13-01", "2026-02-30", "amanhã", "2026-1-1"]) expect(parseValidUntil(bad), bad).toEqual({ ok: false });
  });
});

describe("validUntilDay (campo de data)", () => {
  it("sem vencimento (ou valor inválido) o campo fica vazio", () => {
    expect(validUntilDay(null)).toBe("");
    expect(validUntilDay("lixo")).toBe("");
  });
  it("mostra o dia em Brasília: 23:59:59-03:00 é o dia seguinte em UTC, e o campo não pode andar um dia", () => {
    expect(validUntilDay("2026-12-31T23:59:59-03:00")).toBe("2026-12-31");
    expect(validUntilDay("2027-01-01T02:59:59+00:00")).toBe("2026-12-31"); // o mesmo instante, como o banco devolve (UTC)
    expect(validUntilDay("2026-10-22T02:59:59Z")).toBe("2026-10-21"); // o caso visto em produção: salvo como 21/10
  });
  it("salvar sem mexer na data não muda o vencimento (ida e volta com parseValidUntil)", () => {
    for (const d of ["2026-01-01", "2026-10-21", "2026-12-31", "2028-02-29"]) {
      const p = parseValidUntil(d);
      expect(p.ok && validUntilDay(new Date(p.value!).toISOString())).toBe(d);
    }
  });
});

describe("disableWarning", () => {
  it("sem nada pendente não avisa", () => expect(disableWarning(0, 0)).toBeNull());
  it("diz que os agendamentos ficam e que as tarefas são canceladas", () => {
    const w = disableWarning(3, 5)!;
    expect(w).toContain("3 agendamento(s) futuro(s) continuam marcados");
    expect(w).toContain("5 tarefa(s) automática(s)");
  });
  it("cita só o que existe", () => {
    expect(disableWarning(2, 0)).not.toContain("tarefa");
    expect(disableWarning(0, 4)).not.toContain("agendamento");
  });
});

describe("EVENT_LABEL", () => {
  it("traduz todas as ações do histórico", () => {
    for (const a of ["disabled", "enabled", "validity_changed", "shadow_block", "reconciled", "enforcement_changed"]) expect(EVENT_LABEL[a], a).toBeTruthy();
  });
});

describe("modo da regra (off, shadow, on)", () => {
  const ativo = moduleViews([], NOW);
  const desligado = moduleViews([{ module_key: "agenda", status: "disabled", valid_until: null }], NOW);
  const vencido = moduleViews([{ module_key: "agenda", status: "enabled", valid_until: "2026-10-21T00:00:00Z" }], NOW);
  it("conhece só os três modos e descreve cada um", () => {
    for (const m of ["off", "shadow", "on"]) { expect(isEnforcement(m), m).toBe(true); expect(ENFORCEMENT_MODES[m as "off"].text).toBeTruthy(); }
    for (const m of ["ON", "", null, undefined, "x"]) expect(isEnforcement(m), String(m)).toBe(false);
  });
  it("trocar para o mesmo modo é recusado", () => {
    expect(checkEnforcementChange("off", "off", ativo)).toMatchObject({ ok: false });
    expect(checkEnforcementChange("on", "on", desligado)).toMatchObject({ ok: false });
  });
  it("só 'on' pede confirmação; off e shadow não mudam o que a empresa vê", () => {
    expect(checkEnforcementChange("off", "shadow", desligado)).toEqual({ ok: true, needsConfirm: false, hides: [] });
    expect(checkEnforcementChange("on", "off", desligado)).toEqual({ ok: true, needsConfirm: false, hides: [] });
    expect(checkEnforcementChange("off", "on", ativo)).toEqual({ ok: true, needsConfirm: true, hides: [] });
  });
  it("ao ligar o 'on', diz o que vai sumir: módulo desligado ou vencido", () => {
    expect(checkEnforcementChange("shadow", "on", desligado)).toEqual({ ok: true, needsConfirm: true, hides: ["Agenda"] });
    expect(checkEnforcementChange("shadow", "on", vencido)).toEqual({ ok: true, needsConfirm: true, hides: ["Agenda"] });
  });
});
