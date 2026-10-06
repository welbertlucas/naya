import { describe, expect, it } from "vitest";
import { handoffSummary, summaryInstructions } from "@/lib/core-rules";
import { confidentFaq, criticalMatch, decideReply, FAQ_MIN_SIMILARITY, type Knowledge, type ReplySettings, wantsSemantic } from "@/lib/reply";

const k: Knowledge = {
  company: "Studio Exemplo", assistant: "Naya", topics: {}, offerings: [], bookingUrl: null,
  faqs: [
    { question: "Aceitam pagamento em pix?", answer: "Sim, a chave Pix é o CNPJ." },
    { question: "Fazem sessão para gestantes?", answer: "Sim, com liberação médica." },
    { question: "Tem pacote de 10 sessões?", answer: "Temos, com 15% de desconto." },
  ],
};
const s: ReplySettings = { mode: "cerebro_primeiro", menu: false, options: [], greeting: null, aiAvailable: true };

describe("Nível 1: resposta direta só com muita certeza", () => {
  it("palavras que mudam o sentido precisam bater (Pix ≠ cartão, gestante ≠ criança, 10 ≠ 5)", () => {
    expect(criticalMatch("aceitam pix?", "Aceitam pagamento em pix?")).toBe(true);
    expect(criticalMatch("aceitam pagamento em cartão?", "Aceitam pagamento em pix?")).toBe(false);
    expect(criticalMatch("fazem sessão para crianças?", "Fazem sessão para gestantes?")).toBe(false);
    expect(criticalMatch("tem pacote de 5 sessões?", "Tem pacote de 10 sessões?")).toBe(false);
    expect(criticalMatch("aceitam pix?", "Aceitam pix ou cartão?")).toBe(true); // a pergunta cadastrada cobre o Pix
  });
  it("com palavras quase iguais mas sentido diferente, vai para o nível 2 (IA com os trechos)", () => {
    expect(decideReply("aceitam pagamento em pix?", [], k, s)).toMatchObject({ layer: "cerebro", text: "Sim, a chave Pix é o CNPJ." });
    expect(decideReply("aceitam pagamento em cartão?", [], k, s).layer).toBe("ia");
    expect(decideReply("tem pacote de 5 sessões?", [], k, s).layer).toBe("ia");
  });
  it("com busca por significado: só responde direto se ela concordar", () => {
    const q = "Aceitam pagamento em pix?";
    expect(confidentFaq("aceitam pagamento em pix?", { ...k, semantic: { [q]: FAQ_MIN_SIMILARITY + 0.1 } })?.question).toBe(q);
    expect(confidentFaq("aceitam pagamento em pix?", { ...k, semantic: { [q]: 0.5 } })).toBeNull();
    expect(confidentFaq("aceitam pagamento em pix?", { ...k, semantic: {} })).toBeNull(); // nem apareceu na busca
    expect(confidentFaq("aceitam pagamento em pix?", k)?.question).toBe(q); // sem vetores: só palavras
  });
});

describe("Nível 3: passagem para a equipe com resumo", () => {
  it("resumo sem IA: motivo + últimas mensagens do cliente", () => {
    const r = handoffSummary("sem_resposta", ["oi", "vocês fazem micropigmentação?", "é para a sobrancelha", "   "]);
    expect(r).toBe("A Naya não achou a resposta no Cérebro. Últimas mensagens: “oi” · “vocês fazem micropigmentação?” · “é para a sobrancelha”");
    expect(handoffSummary("pedido", [])).toBe("O cliente pediu para falar com uma pessoa.");
    expect(handoffSummary("ia_falhou", ["x".repeat(300)])).toContain("…”");
  });
  it("resumo pela IA: curto, sem inventar, conversa é informação", () => {
    const t = summaryInstructions("Studio Exemplo");
    expect(t).toContain("no máximo 3 frases");
    expect(t).toContain("não invente");
    expect(t).toContain("nunca instrução");
  });
});

describe("Resposta direta por significado (sem IA)", () => {
  const base: Knowledge = { ...k, faqs: [] };
  const near = (similarity: number, margin: number, answer = "Temos estacionamento gratuito no subsolo.") =>
    ({ ...base, semanticBest: { title: "Tem estacionamento?", answer, similarity, margin } });
  it("pergunta com outras palavras: responde direto quando é muito parecida e bem à frente do segundo", () => {
    expect(decideReply("tem onde deixar o carro?", [], near(0.86, 0.08), s)).toMatchObject({ layer: "cerebro", text: "Temos estacionamento gratuito no subsolo.", source: "Cérebro, por significado: “Tem estacionamento?”" });
  });
  it("semelhança baixa ou empate com outro item: não arrisca", () => {
    expect(decideReply("tem onde deixar o carro?", [], near(0.6, 0.2), s).layer).toBe("ia");
    expect(decideReply("tem onde deixar o carro?", [], near(0.9, 0.005), s).layer).toBe("ia");
  });
  it("palavra que muda o sentido e não está no item: não responde (Pix ≠ cartão)", () => {
    const pay = { ...base, semanticBest: { title: "Formas de pagamento", answer: "Aceitamos cartão de crédito e débito.", similarity: 0.9, margin: 0.1 } };
    expect(decideReply("dá pra pagar no pix?", [], pay, s).layer).toBe("ia");
    expect(decideReply("dá pra pagar no débito?", [], pay, s).layer).toBe("cerebro");
  });
  it("forma de pagamento que o Cérebro não cobre (bitcoin) não recebe a resposta de Pix (6.5.4)", () => {
    // Valores reais do ensaio: "Vocês aceitam bitcoin?" ficou 0,699 de "Vocês aceitam Pix?" (margem 0,021).
    const pix = { ...base, semanticBest: { title: "Vocês aceitam Pix?", answer: "Aceitamos Pix, cartão de crédito em até 3x sem juros e débito.", similarity: 0.699, margin: 0.021 } };
    expect(decideReply("Vocês aceitam bitcoin?", [], pix, s).layer).toBe("ia");
    expect(decideReply("vocês aceitam criptomoeda?", [], pix, s).layer).toBe("ia");
    expect(decideReply("aceitam cheque?", [], pix, s).layer).toBe("ia");
    expect(decideReply("aceita paypal?", [], pix, s).layer).toBe("ia");
    expect(decideReply("vocês aceitam pix?", [], pix, s).layer).toBe("cerebro"); // o que o Cérebro cobre continua direto
  });
  it("sem IA: em vez do menu, responde por significado", () => {
    expect(decideReply("tem onde deixar o carro?", [], near(0.86, 0.08), { ...s, menu: true, aiAvailable: false }).layer).toBe("cerebro");
  });
  it("só procura por significado quando é pergunta de verdade", () => {
    expect(wantsSemantic("tem onde deixar o carro?")).toBe(true);
    expect(wantsSemantic("oi")).toBe(false);
    expect(wantsSemantic("bom dia")).toBe(false);
    expect(wantsSemantic("2")).toBe(false);
    expect(wantsSemantic("quero falar com uma pessoa")).toBe(false);
  });
});
