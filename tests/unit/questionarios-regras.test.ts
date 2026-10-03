import { describe, expect, it } from "vitest";
import { acceptanceHash, acceptsAnswers, answerLabel, assignmentState, normalizeQuestions, publishError, floodedQuestionnaire, validateAnswer, viaProblem } from "@/lib/questionnaire-rules";

describe("normalizeQuestions", () => {
  it("descarta tipo inválido, corta textos, deixa opções únicas e chaves únicas", () => {
    const q = normalizeQuestions([
      { key: "a", type: "escolha_unica", text: "  Fuma?  ", options: ["Sim", "Sim", " Não ", ""], required: true },
      { key: "a", type: "texto_curto", text: "x".repeat(500) },
      { type: "inventado", text: "x" },
      "lixo",
    ]);
    expect(q).toHaveLength(2);
    expect(q[0]).toMatchObject({ key: "a", text: "Fuma?", options: ["Sim", "Não"], required: true });
    expect(q[1].key).not.toBe("a");
    expect(q[1].text).toHaveLength(300);
    expect(q[1].options).toEqual([]); // texto não tem opções
  });
  it("entrada que não é lista vira lista vazia", () => { expect(normalizeQuestions(null)).toEqual([]); expect(normalizeQuestions({})).toEqual([]); });
});

describe("publishError", () => {
  const ok = { title: "PAR-Q", questions: normalizeQuestions([{ key: "p1", type: "sim_nao", text: "Tem dor no peito?" }]), acceptanceRequired: false, acceptanceText: "" };
  it("aceita um questionário completo", () => expect(publishError(ok)).toBeNull());
  it("exige título, pergunta com texto, 2 opções nas escolhas e texto quando o aceite é obrigatório", () => {
    expect(publishError({ ...ok, title: " " })).toMatch(/título/i);
    expect(publishError({ ...ok, questions: [] })).toMatch(/pergunta/i);
    expect(publishError({ ...ok, questions: normalizeQuestions([{ type: "texto_curto", text: "" }]) })).toMatch(/sem texto/);
    expect(publishError({ ...ok, questions: normalizeQuestions([{ type: "escolha_unica", text: "Qual?", options: ["só uma"] }]) })).toMatch(/2 opções/);
    expect(publishError({ ...ok, acceptanceRequired: true, acceptanceText: "  " })).toMatch(/aceite/i);
    expect(publishError({ ...ok, acceptanceRequired: true, acceptanceText: "Declaro." })).toBeNull();
  });
});

describe("validateAnswer", () => {
  const opts = ["A", "B", "C"];
  it("obrigatória vazia falha; opcional vazia vira sem resposta", () => {
    expect(validateAnswer({ type: "texto_curto", required: true, options: [] }, "  ")).toEqual({ ok: false });
    expect(validateAnswer({ type: "texto_curto", required: false, options: [] }, "")).toEqual({ ok: true, value: null });
  });
  it("cada tipo converte e valida", () => {
    expect(validateAnswer({ type: "escolha_unica", required: true, options: opts }, "B")).toEqual({ ok: true, value: { option: "B" } });
    expect(validateAnswer({ type: "escolha_unica", required: true, options: opts }, "Z")).toEqual({ ok: false }); // fora das opções da versão
    expect(validateAnswer({ type: "multipla_escolha", required: true, options: opts }, ["A", "C", "A"])).toEqual({ ok: true, value: { options: ["A", "C"] } });
    expect(validateAnswer({ type: "multipla_escolha", required: true, options: opts }, ["A", "X"])).toEqual({ ok: false });
    expect(validateAnswer({ type: "sim_nao", required: true, options: [] }, "sim")).toEqual({ ok: true, value: { bool: true } });
    expect(validateAnswer({ type: "sim_nao", required: true, options: [] }, "talvez")).toEqual({ ok: false });
    expect(validateAnswer({ type: "numero", required: true, options: [] }, "72,5")).toEqual({ ok: true, value: { number: 72.5 } });
    expect(validateAnswer({ type: "numero", required: true, options: [] }, "abc")).toEqual({ ok: false });
    expect(validateAnswer({ type: "data", required: true, options: [] }, "1990-05-17")).toEqual({ ok: true, value: { date: "1990-05-17" } });
    expect(validateAnswer({ type: "data", required: true, options: [] }, "17/05/1990")).toEqual({ ok: false });
    expect(validateAnswer({ type: "escala_1_5", required: true, options: [] }, "4")).toEqual({ ok: true, value: { score: 4 } });
    expect(validateAnswer({ type: "escala_1_5", required: true, options: [] }, "9")).toEqual({ ok: false });
    expect(validateAnswer({ type: "texto_curto", required: true, options: [] }, "x".repeat(201))).toEqual({ ok: false });
  });
  it("answerLabel mostra cada valor de forma legível", () => {
    expect(answerLabel({ bool: false })).toBe("Não"); expect(answerLabel({ options: ["A", "B"] })).toBe("A, B");
    expect(answerLabel({ date: "1990-05-17" })).toBe("17/05/1990"); expect(answerLabel({ score: 4 })).toBe("4 de 5");
  });
});

describe("aceite, envio e atribuição", () => {
  it("o hash identifica o texto exato (qualquer mudança gera outro)", () => {
    const a = acceptanceHash("Declaro que sou eu.");
    expect(a).toMatch(/^[0-9a-f]{64}$/); expect(acceptanceHash("Declaro que sou eu.")).toBe(a); expect(acceptanceHash("Declaro que sou eu!")).not.toBe(a);
  });
  it("canais de envio: link sempre serve; e-mail precisa de e-mail; WhatsApp precisa de conversa; quem pediu para não receber só por link", () => {
    const c = { email: "ana@x.com", optedOut: false, hasWhatsapp: true };
    expect(viaProblem("link", { email: null, optedOut: true, hasWhatsapp: false })).toBeNull();
    expect(viaProblem("email", c)).toBeNull(); expect(viaProblem("whatsapp", c)).toBeNull();
    expect(viaProblem("email", { ...c, email: null })).toMatch(/e-mail/);
    expect(viaProblem("whatsapp", { ...c, hasWhatsapp: false })).toMatch(/WhatsApp/);
    expect(viaProblem("email", { ...c, optedOut: true })).toMatch(/não receber/);
  });
  it("a atribuição decide: aberta, já respondida ou indisponível (cancelada, expirada ou com prazo vencido)", () => {
    const now = new Date("2026-10-10T12:00:00Z");
    expect(assignmentState({ status: "enviado", expiresAt: null }, now)).toBe("aberta");
    expect(assignmentState({ status: "pendente", expiresAt: "2026-10-11T00:00:00Z" }, now)).toBe("aberta");
    expect(assignmentState({ status: "enviado", expiresAt: "2026-10-10T12:00:00Z" }, now)).toBe("indisponivel");
    expect(assignmentState({ status: "respondido", expiresAt: null }, now)).toBe("respondida");
    expect(assignmentState({ status: "cancelado", expiresAt: null }, now)).toBe("indisponivel");
    expect(assignmentState({ status: "expirado", expiresAt: null }, now)).toBe("indisponivel");
  });
  it("só aceita respostas se está ativo e tem versão publicada; freio contra enchente", () => {
    expect(acceptsAnswers({ status: "ativo", currentVersionId: "v" })).toBe(true);
    expect(acceptsAnswers({ status: "arquivado", currentVersionId: "v" })).toBe(false);
    expect(acceptsAnswers({ status: "ativo", currentVersionId: null })).toBe(false);
    expect(floodedQuestionnaire(59)).toBe(false); expect(floodedQuestionnaire(60)).toBe(true);
  });
});

import { sameContent } from "@/lib/questionnaire-rules";
import { formatBrPhone } from "@/lib/phone";
describe("sameContent e telefone", () => {
  const base = { title: "PAR-Q", intro: null, thank_you_text: "Obrigado!", acceptance_required: true, acceptance_text: "Declaro.", questions: [{ key: "p1", type: "sim_nao", text: "Dor?", description: "", options: [], required: true }] };
  it("igual: nada mudou (espaços e vazio vs nulo não contam)", () => {
    expect(sameContent(base, { ...base, title: " PAR-Q ", intro: "" })).toBe(true);
    expect(sameContent({ ...base, acceptance_required: false, acceptance_text: "a" }, { ...base, acceptance_required: false, acceptance_text: "b" })).toBe(true); // sem aceite, o texto não importa
  });
  it("qualquer mudança real é diferente (pergunta, opção, obrigatoriedade, aceite, título)", () => {
    expect(sameContent(base, { ...base, title: "PAR-Q 2" })).toBe(false);
    expect(sameContent(base, { ...base, questions: [{ ...base.questions[0], text: "Dor forte?" }] })).toBe(false);
    expect(sameContent(base, { ...base, questions: [{ ...base.questions[0], required: false }] })).toBe(false);
    expect(sameContent(base, { ...base, questions: [] })).toBe(false);
    expect(sameContent(base, { ...base, acceptance_text: "Outro texto." })).toBe(false);
  });
  it("telefone para exibição", () => {
    expect(formatBrPhone("5561992121026")).toBe("(61) 99212-1026");
    expect(formatBrPhone("556133334444")).toBe("(61) 3333-4444");
    expect(formatBrPhone("abc")).toBe("abc"); expect(formatBrPhone(null)).toBe("");
  });
});
