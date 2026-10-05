import { describe, expect, it } from "vitest";
import { budgetBlock, budgetNotice, isUnderBudget, MAX_DAILY_AI_BUDGET_CENTS, parseBudgetCents } from "@/lib/ai-budget";
import { costMicros } from "@/lib/ai-prompt";

describe("teto diário de IA", () => {
  it("sem configuração usa o padrão de 200 centavos", () => {
    expect(isUnderBudget({ cost_micros: 1_990_000, budget_cents: null })).toBe(true);
    expect(isUnderBudget({ cost_micros: 2_000_000 })).toBe(false);
  });
  it("teto 0 desliga a IA, mesmo sem gasto", () => {
    expect(budgetBlock({ cost_micros: 0, budget_cents: 0 })).toBe("off");
    expect(isUnderBudget({ cost_micros: 0, budget_cents: 0 })).toBe(false);
  });
  it("1 centavo = 10.000 micros: 199 centavos de gasto com teto 200 está abaixo; 200 está no limite", () => {
    expect(costMicros("gpt-4o-mini", 1_000_000, 0)).toBe(150_000); // US$ 0,15 = 15 centavos = 150.000 micros
    expect(isUnderBudget({ cost_micros: 199 * 10_000, budget_cents: 200 })).toBe(true);
    expect(budgetBlock({ cost_micros: 200 * 10_000, budget_cents: 200 })).toBe("reached");
    expect(isUnderBudget({ cost_micros: 200 * 10_000, budget_cents: 200 })).toBe(false);
  });
  it("valor positivo: gasto abaixo libera e acima bloqueia", () => {
    expect(isUnderBudget({ cost_micros: 500_000, budget_cents: 100 })).toBe(true);
    expect(isUnderBudget({ cost_micros: 1_500_000, budget_cents: 100 })).toBe(false);
  });
  it("limite máximo funciona", () => {
    expect(isUnderBudget({ cost_micros: 999_000_000, budget_cents: MAX_DAILY_AI_BUDGET_CENTS })).toBe(true);
    expect(isUnderBudget({ cost_micros: 1_000_000_000, budget_cents: MAX_DAILY_AI_BUDGET_CENTS })).toBe(false);
  });
  it("falha ao ler o gasto: a IA não responde", () => {
    expect(budgetBlock(null, true)).toBe("error");
    expect(budgetBlock({ cost_micros: 0, budget_cents: 200 }, true)).toBe("error");
    expect(budgetBlock(null)).toBe("error");
  });
  it("mensagens: desligada, erro e atingido são diferentes", () => {
    const reached = "atingido";
    expect(budgetNotice("reached", reached)).toBe(reached);
    expect(budgetNotice("off", reached)).toMatch(/desligada/);
    expect(budgetNotice("error", reached)).toMatch(/Não foi possível conferir/);
    expect(budgetNotice("off", reached)).not.toBe(budgetNotice("reached", reached));
  });
});

describe("campo do teto diário (em dólares)", () => {
  it("aceita vírgula e ponto decimais", () => {
    expect(parseBudgetCents("1,50")).toBe(150);
    expect(parseBudgetCents("1.50")).toBe(150);
    expect(parseBudgetCents("2")).toBe(200);
    expect(parseBudgetCents(" US$ 3,5 ")).toBe(350);
  });
  it("só um 0 digitado de propósito grava 0", () => {
    expect(parseBudgetCents("0")).toBe(0);
    expect(parseBudgetCents("0,00")).toBe(0);
  });
  it("vazio, espaços, texto, negativo e formato estranho mantêm o valor atual", () => {
    for (const v of ["", "   ", "abc", "-1", "-0", "1,2,3", "1,234", "NaN", "1e3", ","]) expect(parseBudgetCents(v)).toBeNull();
  });
  it("acima do máximo fica no máximo", () => {
    expect(parseBudgetCents("5000")).toBe(MAX_DAILY_AI_BUDGET_CENTS);
    expect(parseBudgetCents("1000")).toBe(MAX_DAILY_AI_BUDGET_CENTS);
  });
});
