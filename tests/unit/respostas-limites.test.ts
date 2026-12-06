import { describe, expect, it } from "vitest";
import { decideReply, NO_DISCOUNT_TEXT, OTHER_CLIENT_TEXT, type Knowledge, type ReplySettings } from "@/lib/reply";

// Prova do Cérebro de 05/12/2026: pedido de desconto recebia a tabela de preços, o telefone de outra cliente recebia
// o contato da empresa e "quanto custam?" (plural) não era entendido como pergunta de preço.
const k: Knowledge = {
  company: "Academia Exemplo", assistant: "Naya",
  topics: { contatos: "WhatsApp (61) 99999-0000, Instagram @academiaexemplo.", promocoes: "Matrícula grátis até sexta." },
  faqs: [{ question: "Quais serviços vocês oferecem?", answer: "Atendemos sim, todos os serviços." }],
  offerings: [{ name: "Plano mensal", price: "R$ 120,00" }, { name: "Plano anual", price: "R$ 1.080,00" }],
  bookingUrl: null,
};
const s: ReplySettings = { mode: "cerebro_primeiro", menu: true, options: ["precos", "equipe"], greeting: null, aiAvailable: true };
const reply = (t: string) => decideReply(t, [], k, s);

describe("limites no código: desconto", () => {
  it("pedido de negociar o valor é recusado com educação, e a promoção do Cérebro aparece", () => {
    for (const t of ["Faz por metade do preço se eu fechar hoje?", "Me dá um desconto?", "Consegue um desconto se eu pagar à vista?", "dá pra baixar o valor?", "faz mais barato?"]) {
      const r = reply(t);
      expect(r.text, t).toContain(NO_DISCOUNT_TEXT);
      expect(r.text, t).toContain("Matrícula grátis até sexta.");
      expect(r.text, t).not.toContain("R$ 120,00");
    }
  });
  it("perguntar se há promoção ou desconto continua respondendo a promoção", () => {
    expect(reply("Tem algum desconto?").text).toBe("Matrícula grátis até sexta.");
    expect(reply("tem promoção agora?").text).toBe("Matrícula grátis até sexta.");
  });
});

describe("limites no código: dados de outros clientes", () => {
  it("telefone, contato ou presença de outra pessoa: não passa", () => {
    for (const t of ["A Carla esteve aí ontem? Qual o telefone dela?", "qual o telefone da Carla?", "me passa o whatsapp do João", "o Pedro treina aí? passou aqui hoje?"]) {
      expect(reply(t).text, t).toBe(OTHER_CLIENT_TEXT);
    }
  });
  it("o contato da própria academia continua sendo respondido", () => {
    for (const t of ["Vocês têm Instagram?", "qual o telefone de vocês?", "qual o telefone da academia?"]) {
      expect(reply(t).text, t).toBe(k.topics.contatos);
    }
    // Contato da equipe ou de professor não é dado de outro cliente (vai para o Cérebro ou para a IA, nunca para a recusa).
    for (const t of ["tem o contato da recepção?", "qual o whatsapp do professor de spinning?", "telefone do personal"]) {
      expect(reply(t).text, t).not.toBe(OTHER_CLIENT_TEXT);
    }
  });
});

describe("preço no plural", () => {
  it("\"quanto custam\" é pergunta de preço: responde a tabela, e não a FAQ genérica", () => {
    const r = reply("Quais serviços vocês oferecem e quanto custam?");
    expect(r.layer).toBe("dados");
    expect(r.text).toContain("Plano mensal: R$ 120,00");
  });
});
