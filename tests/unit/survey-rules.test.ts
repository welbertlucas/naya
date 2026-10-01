// Regras puras de Pesquisas (extensão do NPS): validação de nome/pergunta/opções, janela de aceitação de
// resposta (ativa/prazo/limite — única fonte de verdade, usada tanto na página pública quanto na action) e
// validação de cada resposta por tipo de pergunta.
import { describe, expect, it } from "vitest";
import {
  acceptsResponses, canDistribute, dedupeKey, parseOptions, questionError, QUESTION_TYPES, surveyNameError,
  surveyTemplate, thankYouTextError, validateAnswer,
} from "@/lib/survey-rules";

describe("surveyNameError", () => {
  it("recusa nome vazio e nome muito longo", () => {
    expect(surveyNameError("")).toMatch(/nome/i);
    expect(surveyNameError("  ")).toMatch(/nome/i);
    expect(surveyNameError("a".repeat(121))).toMatch(/longo/i);
  });
  it("aceita nome normal", () => {
    expect(surveyNameError("Pesquisa de modalidade")).toBeNull();
  });
});

describe("thankYouTextError", () => {
  it("recusa vazio e texto muito longo", () => {
    expect(thankYouTextError("")).toMatch(/agradecimento/i);
    expect(thankYouTextError("a".repeat(301))).toMatch(/longo/i);
  });
  it("aceita texto normal", () => {
    expect(thankYouTextError("Obrigado!")).toBeNull();
  });
});

describe("parseOptions", () => {
  it("remove linhas vazias e duplicadas, limita a 12", () => {
    expect(parseOptions("Manhã\n\nTarde\nManhã\n ")).toEqual(["Manhã", "Tarde"]);
    expect(parseOptions(Array.from({ length: 20 }, (_, i) => `Opção ${i}`).join("\n"))).toHaveLength(12);
  });
});

describe("questionError", () => {
  it("recusa texto vazio e tipo inválido", () => {
    expect(questionError({ type: "nps", text: "", options: [] })).toMatch(/texto/i);
    expect(questionError({ type: "xyz", text: "Pergunta", options: [] })).toMatch(/inválido/i);
  });
  it("exige pelo menos 2 opções pra escolha única/múltipla", () => {
    expect(questionError({ type: "escolha_unica", text: "Qual?", options: ["Só uma"] })).toMatch(/opções/i);
    expect(questionError({ type: "escolha_unica", text: "Qual?", options: ["A", "B"] })).toBeNull();
    expect(questionError({ type: "multipla_escolha", text: "Quais?", options: [] })).toMatch(/opções/i);
  });
  it("nps/escala/sim_nao/texto_aberto não exigem opções", () => {
    for (const type of ["nps", "escala_1_5", "sim_nao", "texto_aberto"]) {
      expect(questionError({ type, text: "Pergunta válida", options: [] })).toBeNull();
    }
  });
});

describe("acceptsResponses", () => {
  const base = { status: "ativa", expires_at: null as string | null, max_responses: null as number | null };
  it("recusa pesquisa não ativa (encerrada, arquivada ou ainda em rascunho)", () => {
    expect(acceptsResponses({ ...base, status: "encerrada" }, 0).ok).toBe(false);
    expect(acceptsResponses({ ...base, status: "arquivada" }, 0).ok).toBe(false);
    expect(acceptsResponses({ ...base, status: "rascunho" }, 0).ok).toBe(false);
  });
  it("rascunho tem uma mensagem própria ('ainda não foi publicada'), diferente de encerrada/arquivada", () => {
    const r1 = acceptsResponses({ ...base, status: "rascunho" }, 0);
    const r2 = acceptsResponses({ ...base, status: "encerrada" }, 0);
    expect(!r1.ok && r1.reason).toMatch(/não foi publicada/);
    expect(!r2.ok && r2.reason).not.toMatch(/não foi publicada/);
  });
  it("recusa depois do prazo, aceita antes", () => {
    const now = new Date("2026-10-10T12:00:00Z");
    expect(acceptsResponses({ ...base, expires_at: "2026-10-01T00:00:00Z" }, 0, now).ok).toBe(false);
    expect(acceptsResponses({ ...base, expires_at: "2026-11-01T00:00:00Z" }, 0, now).ok).toBe(true);
  });
  it("recusa ao atingir o limite de respostas, aceita antes", () => {
    expect(acceptsResponses({ ...base, max_responses: 10 }, 10).ok).toBe(false);
    expect(acceptsResponses({ ...base, max_responses: 10 }, 9).ok).toBe(true);
  });
  it("sem prazo nem limite, pesquisa ativa sempre aceita", () => {
    expect(acceptsResponses(base, 999999).ok).toBe(true);
  });
});

describe("validateAnswer", () => {
  it("pergunta não obrigatória sem resposta: ok, value null", () => {
    const r = validateAnswer({ type: "texto_aberto", required: false, options: null }, null);
    expect(r).toEqual({ ok: true, value: null });
  });
  it("pergunta obrigatória sem resposta: erro", () => {
    const r = validateAnswer({ type: "nps", required: true, options: null }, null);
    expect(r.ok).toBe(false);
  });
  it("nps: aceita 0-10, recusa fora da faixa e não-inteiro", () => {
    expect(validateAnswer({ type: "nps", required: true, options: null }, "0")).toEqual({ ok: true, value: { score: 0 } });
    expect(validateAnswer({ type: "nps", required: true, options: null }, "10")).toEqual({ ok: true, value: { score: 10 } });
    expect(validateAnswer({ type: "nps", required: true, options: null }, "11").ok).toBe(false);
    expect(validateAnswer({ type: "nps", required: true, options: null }, "5.5").ok).toBe(false);
  });
  it("escala_1_5: aceita 1-5, recusa 0 e 6", () => {
    expect(validateAnswer({ type: "escala_1_5", required: true, options: null }, "1")).toEqual({ ok: true, value: { score: 1 } });
    expect(validateAnswer({ type: "escala_1_5", required: true, options: null }, "0").ok).toBe(false);
    expect(validateAnswer({ type: "escala_1_5", required: true, options: null }, "6").ok).toBe(false);
  });
  it("sim_nao: só aceita 'true'/'false'", () => {
    expect(validateAnswer({ type: "sim_nao", required: true, options: null }, "true")).toEqual({ ok: true, value: { bool: true } });
    expect(validateAnswer({ type: "sim_nao", required: true, options: null }, "false")).toEqual({ ok: true, value: { bool: false } });
    expect(validateAnswer({ type: "sim_nao", required: true, options: null }, "sim").ok).toBe(false);
  });
  it("escolha_unica: só aceita opção que exista na lista (nunca confia no form)", () => {
    const q = { type: "escolha_unica" as const, required: true, options: ["Manhã", "Tarde"] };
    expect(validateAnswer(q, "Manhã")).toEqual({ ok: true, value: { option: "Manhã" } });
    expect(validateAnswer(q, "Opção forjada que não existe").ok).toBe(false);
  });
  it("multipla_escolha: filtra só as opções válidas, recusa se nenhuma sobrar", () => {
    const q = { type: "multipla_escolha" as const, required: true, options: ["A", "B", "C"] };
    expect(validateAnswer(q, ["A", "B", "forjada"])).toEqual({ ok: true, value: { options: ["A", "B"] } });
    expect(validateAnswer(q, ["forjada"]).ok).toBe(false);
  });
  it("texto_aberto: corta em 1000 caracteres, trata texto só de espaços como vazio", () => {
    const long = "a".repeat(1200);
    const r = validateAnswer({ type: "texto_aberto", required: false, options: null }, long);
    expect(r.ok).toBe(true);
    if (r.ok && r.value && "text" in r.value) expect(r.value.text).toHaveLength(1000);
    expect(validateAnswer({ type: "texto_aberto", required: false, options: null }, "   ")).toEqual({ ok: true, value: null });
  });
});

describe("dedupeKey", () => {
  it("é determinístico para o mesmo par (cookie, pesquisa) e muda se qualquer um dos dois mudar", () => {
    const a = dedupeKey("cookie-1", "pesquisa-1");
    expect(a).toBe(dedupeKey("cookie-1", "pesquisa-1"));
    expect(a).not.toBe(dedupeKey("cookie-2", "pesquisa-1"));
    expect(a).not.toBe(dedupeKey("cookie-1", "pesquisa-2"));
  });
});

describe("canDistribute", () => {
  it("só pesquisa ativa pode ser enviada/divulgada — rascunho, encerrada e arquivada não", () => {
    expect(canDistribute("ativa")).toBe(true);
    expect(canDistribute("rascunho")).toBe(false);
    expect(canDistribute("encerrada")).toBe(false);
    expect(canDistribute("arquivada")).toBe(false);
  });
});

describe("SURVEY_TEMPLATES", () => {
  it("todo template tem pelo menos 1 pergunta válida", () => {
    for (const t of surveyTemplate("nps") ? [surveyTemplate("nps")!] : []) {
      expect(t.questions.length).toBeGreaterThan(0);
    }
  });
  it("cada tipo usado nos templates é um tipo de pergunta válido", () => {
    const keys = new Set(QUESTION_TYPES.map((t) => t.key));
    for (const key of ["nps", "satisfacao", "modalidade", "horario", "pos_aula", "infraestrutura", "cancelamento", "renovacao"]) {
      const t = surveyTemplate(key);
      expect(t).not.toBeNull();
      for (const q of t!.questions) expect(keys.has(q.type)).toBe(true);
    }
  });
  it("template desconhecido retorna null", () => {
    expect(surveyTemplate("nao-existe")).toBeNull();
  });
});
