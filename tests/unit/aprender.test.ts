import { describe, expect, it } from "vitest";
import { aiDidntKnow, learnDecision } from "@/lib/learning-rules";
import { decideReply, type Knowledge, type ReplySettings } from "@/lib/reply";

const faqs = [{ question: "Atendem homens?", answer: "Atendemos sim." }];

describe("a Naya aprende com as respostas da IA", () => {
  it("resposta boa da IA vira sugestão para o dono aprovar", () => {
    expect(learnDecision("¿Tienen estacionamiento cerca?", "Sí, hay un estacionamiento al lado del estudio.", faqs, [])).toBe("sugestao");
  });
  it("quando a IA não sabia, a pergunta vai como “sem resposta”", () => {
    expect(aiDidntKnow("Vou confirmar com a equipe e já te respondo.")).toBe(true);
    expect(aiDidntKnow("I'll check with our team and get back to you.")).toBe(true);
    expect(learnDecision("Vocês fazem micropigmentação?", "Vou confirmar com a equipe e te aviso!", faqs, [])).toBe("sem_resposta");
  });
  it("não repete: pergunta curta, já esperando o dono ou que o Cérebro já sabe", () => {
    expect(learnDecision("oi", "Oi! Como posso ajudar?", faqs, [])).toBe("ignorar");
    expect(learnDecision("Tem estacionamento perto?", "Sim.", faqs, ["tem estacionamento perto?"])).toBe("ignorar");
    expect(learnDecision("Vocês atendem homens?", "Sim!", faqs, [])).toBe("ignorar");
  });
  it("aprovada em espanhol, a Naya responde sozinha com a IA desligada", () => {
    const k: Knowledge = {
      company: "Studio", assistant: "Naya", topics: {}, offerings: [], bookingUrl: null,
      faqs: [{ question: "¿Tienen estacionamiento cerca?", answer: "Sí, hay un estacionamiento al lado del estudio." }],
    };
    const s: ReplySettings = { mode: "cerebro_primeiro", menu: true, options: [], greeting: null, aiAvailable: false, languages: ["pt", "es"] };
    expect(decideReply("Hola, ¿tienen estacionamiento cerca?", [], k, s)).toMatchObject({ layer: "cerebro", language: "es", text: "Sí, hay un estacionamiento al lado del estudio." });
  });
});
