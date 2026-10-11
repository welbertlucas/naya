// Regras puras do follow-up de contatos sem agendamento: padrão 1/3/7, dias configuráveis (adicionar, remover, alterar), validação.
import { describe, expect, it } from "vitest";
import { DEFAULT_FOLLOW_UP_STEPS, FOLLOW_UP_LIMITS, followUpStepsFromDb, validateFollowUp } from "@/lib/follow-up-rules";

const rows = (...days: (number | string)[]) => days.map((d) => ({ days: String(d), text: `Mensagem do dia ${d}, {primeiro_nome}` }));
const ok = (input: Parameters<typeof validateFollowUp>[0]) => { const r = validateFollowUp(input); if (!r.ok) throw new Error(r.error); return r.value; };

describe("padrão", () => {
  it("os dias 1, 3 e 7 são o padrão, e cada texto passa na própria validação", () => {
    expect(DEFAULT_FOLLOW_UP_STEPS.map((s) => s.days)).toEqual([1, 3, 7]);
    const v = ok({ rows: DEFAULT_FOLLOW_UP_STEPS.map((s) => ({ days: String(s.days), text: s.text })) });
    expect(v.steps).toEqual(DEFAULT_FOLLOW_UP_STEPS);
  });
});

describe("dias configuráveis", () => {
  it("sequência personalizada [2, 5, 10, 14]", () => {
    expect(ok({ rows: rows(2, 5, 10, 14) }).steps.map((s) => s.days)).toEqual([2, 5, 10, 14]);
  });
  it("adicionar, remover e alterar: o resultado é exatamente o que foi digitado, em ordem crescente", () => {
    const base = DEFAULT_FOLLOW_UP_STEPS.map((s) => ({ days: String(s.days), text: s.text }));
    expect(ok({ rows: [...base, { days: "14", text: "Mais um" }] }).steps.map((s) => s.days)).toEqual([1, 3, 7, 14]); // adicionou
    expect(ok({ rows: base.filter((r) => r.days !== "3") }).steps.map((s) => s.days)).toEqual([1, 7]); // removeu
    expect(ok({ rows: base.map((r) => (r.days === "3" ? { ...r, days: "4" } : r)) }).steps.map((s) => s.days)).toEqual([1, 4, 7]); // alterou
    expect(ok({ rows: rows(7, 1, 3) }).steps.map((s) => s.days)).toEqual([1, 3, 7]); // ordena sozinho
  });
  it("só um dia já basta; linhas totalmente em branco são ignoradas", () => {
    expect(ok({ rows: [...rows(5), { days: "", text: "" }] }).steps).toHaveLength(1);
  });
  it("recusa: sem nenhum dia, mais de 6, dia repetido, zero, negativo, decimal, texto no lugar de número, acima de 60", () => {
    expect(validateFollowUp({ rows: [{ days: "", text: "" }] })).toMatchObject({ ok: false, error: expect.stringMatching(/pelo menos um/) });
    expect(validateFollowUp({ rows: rows(1, 2, 3, 4, 5, 6, 7) })).toMatchObject({ ok: false, error: expect.stringContaining(`${FOLLOW_UP_LIMITS.maxSteps}`) });
    expect(validateFollowUp({ rows: rows(3, 3) })).toMatchObject({ ok: false, error: expect.stringMatching(/mais de uma vez/) });
    for (const bad of ["0", "-1", "1.5", "abc", "61", ""]) {
      expect(validateFollowUp({ rows: [{ days: bad, text: "Oi" }] }).ok).toBe(false);
    }
  });
  it("o limite de 60 dias e de 6 mensagens são aceitos", () => {
    expect(ok({ rows: rows(60) }).steps[0].days).toBe(60);
    expect(ok({ rows: rows(1, 2, 3, 4, 5, 6) }).steps).toHaveLength(6);
  });
});

describe("texto", () => {
  it("obrigatório, até 1.000 caracteres, só variáveis do contato e da empresa", () => {
    expect(validateFollowUp({ rows: [{ days: "1", text: "  " }] })).toMatchObject({ ok: false, error: expect.stringMatching(/escreva a mensagem/) });
    expect(validateFollowUp({ rows: [{ days: "1", text: "x".repeat(1001) }] }).ok).toBe(false);
    expect(ok({ rows: [{ days: "1", text: "x".repeat(1000) }] }).steps).toHaveLength(1);
    for (const v of ["servico", "data", "hora", "profissional"]) {
      expect(validateFollowUp({ rows: [{ days: "1", text: `Oi {${v}}` }] })).toMatchObject({ ok: false, error: expect.stringContaining(`{${v}}`) });
    }
    expect(ok({ rows: [{ days: "1", text: "{nome} da {empresa}, com {assistente}" }] }).steps).toHaveLength(1);
  });
});

describe("parar quando e intervalo", () => {
  it("normaliza stop_when e cooldown (0 e vazio = sem intervalo)", () => {
    expect(ok({ rows: rows(1), stop_when: ["agendamento_mudou", "respondeu", "respondeu"], cooldown_days: "30" })).toMatchObject({ stop_when: ["respondeu", "agendamento_mudou"], cooldown_days: 30 });
    expect(ok({ rows: rows(1) })).toMatchObject({ stop_when: null, cooldown_days: null });
    expect(ok({ rows: rows(1), cooldown_days: "0" }).cooldown_days).toBeNull();
    expect(validateFollowUp({ rows: rows(1), stop_when: ["abriu"] })).toMatchObject({ ok: false });
    for (const bad of ["-1", "366", "1.5", "x"]) expect(validateFollowUp({ rows: rows(1), cooldown_days: bad }).ok).toBe(false);
  });
});

describe("persistência", () => {
  it("o que foi salvo volta igual para o formulário (ida e volta) e entradas estranhas do banco são ignoradas", () => {
    const saved = ok({ rows: rows(2, 5, 10) }).steps;
    expect(followUpStepsFromDb(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(followUpStepsFromDb(null)).toEqual([]);
    expect(followUpStepsFromDb([{ after_hours: 24, text: "legado" }, { days: "1", text: "x" }, { days: 2, text: "ok" }])).toEqual([{ days: 2, text: "ok" }]);
  });
});
