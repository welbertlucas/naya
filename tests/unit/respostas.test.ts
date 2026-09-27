import { describe, expect, it } from "vitest";
import { decideReply, matchFaq, type Knowledge, type ReplySettings, type Turn } from "@/lib/reply";

const k: Knowledge = {
  company: "Studio Exemplo", assistant: "Naya",
  topics: { endereco: "Rua das Flores, 123", horarios: "Segunda a sexta, 9h às 19h. Sábado, 9h às 14h.", pagamento: "Pix, cartão e dinheiro.", cancelamento: "Avise com 24h." },
  faqs: [{ question: "Atendem homens?", answer: "Atendemos sim." }, { question: "Tem estacionamento no local?", answer: "Temos convênio com o estacionamento ao lado." }],
  offerings: [{ name: "Limpeza de pele", price: "R$ 180,00" }, { name: "Avaliação de pele", price: "gratuito" }, { name: "Drenagem linfática", price: "de R$ 150,00 por R$ 129,00" }],
  bookingUrl: "https://naya.app/agendar/studio",
};
const s: ReplySettings = { mode: "cerebro_primeiro", menu: true, options: ["agendar", "precos", "endereco", "pagamento", "equipe"], greeting: null, aiAvailable: true };

describe("ordem das respostas", () => {
  it("responde pelo Cérebro e pelos dados da empresa sem IA", () => {
    expect(decideReply("vocês atendem sábado?", [], k, s)).toMatchObject({ layer: "cerebro", text: k.topics.horarios });
    expect(decideReply("Aceita pix?", [], k, s)).toMatchObject({ layer: "cerebro", text: "Pix, cartão e dinheiro." });
    expect(decideReply("quanto custa a drenagem?", [], k, s).text).toContain("Drenagem linfática: de R$ 150,00 por R$ 129,00");
    expect(decideReply("quero agendar", [], k, s)).toMatchObject({ layer: "dados" });
    expect(decideReply("qual o valor da limpeza de pele?", [], k, s).text).not.toContain("Avaliação");
    expect(decideReply("vocês atendem homens?", [], k, s)).toMatchObject({ layer: "cerebro", text: "Atendemos sim." });
  });
  it("não troca a resposta quando a pergunta é parecida mas diferente", () => {
    expect(matchFaq("atendem crianças?", k.faqs)).toBeNull();
  });
  it("sem resposta: primeiro o menu, depois a IA", () => {
    const first = decideReply("vocês fazem micropigmentação?", [], k, s);
    expect(first.layer).toBe("menu");
    const history: Turn[] = [{ from: "cliente", text: "vocês fazem micropigmentação?" }, { from: "naya", text: first.text, layer: "menu", menu: first.menu }];
    expect(decideReply("é para as sobrancelhas", history, k, s).layer).toBe("ia");
    expect(decideReply("3", history, k, s)).toMatchObject({ layer: "cerebro" });
    expect(decideReply("5", history, k, s)).toMatchObject({ layer: "equipe", handoff: true });
  });
  it("oi abre o menu; pedir uma pessoa passa na frente", () => {
    expect(decideReply("Oi!", [], k, s).layer).toBe("menu");
    expect(decideReply("quero falar com um atendente", [], k, s)).toMatchObject({ layer: "equipe", handoff: true });
  });
  it("sem IA disponível: menu e depois a equipe (e a pergunta fica pendente para o Cérebro)", () => {
    const off = { ...s, aiAvailable: false };
    const first = decideReply("fazem micro?", [], k, off);
    const history: Turn[] = [{ from: "naya", text: first.text, layer: "menu", menu: first.menu }];
    expect(decideReply("é para sobrancelha", history, k, off)).toMatchObject({ layer: "equipe", unanswered: true });
  });
  it("modo IA conversa: a IA responde tudo, menos o pedido de uma pessoa", () => {
    const ia = { ...s, mode: "ia_primeiro" as const };
    expect(decideReply("aceita pix?", [], k, ia).layer).toBe("ia");
    expect(decideReply("quero falar com uma pessoa", [], k, ia).layer).toBe("equipe");
  });
});
