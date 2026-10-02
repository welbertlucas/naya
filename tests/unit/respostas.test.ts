import { describe, expect, it } from "vitest";
import { decideReply, detectLanguage, matchFaq, type Knowledge, type ReplySettings, type Turn } from "@/lib/reply";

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
  it("sem resposta pronta: a IA entra antes do menu", () => {
    expect(decideReply("vocês fazem micropigmentação?", [], k, s).layer).toBe("ia");
  });
  it("sem resposta pronta e sem IA disponível: o menu com números, e a opção escolhida responde", () => {
    const noAi = { ...s, aiAvailable: false };
    const first = decideReply("vocês fazem micropigmentação?", [], k, noAi);
    expect(first.layer).toBe("menu");
    const history: Turn[] = [{ from: "cliente", text: "vocês fazem micropigmentação?" }, { from: "naya", text: first.text, layer: "menu", menu: first.menu }];
    expect(decideReply("3", history, k, noAi)).toMatchObject({ layer: "cerebro" });
    expect(decideReply("5", history, k, noAi)).toMatchObject({ layer: "equipe", handoff: true });
    // Já mostrou o menu e a pessoa escreveu outra coisa: sem IA, vai para a equipe.
    expect(decideReply("é para as sobrancelhas", history, k, noAi)).toMatchObject({ layer: "equipe", handoff: true });
  });
  it("oi abre o menu; pedir uma pessoa passa na frente", () => {
    expect(decideReply("Oi!", [], k, s).layer).toBe("menu");
    expect(decideReply("quero falar com um atendente", [], k, s)).toMatchObject({ layer: "equipe", handoff: true });
  });
  it("o cliente pede para ver o menu de novo, no meio de qualquer conversa", () => {
    const history: Turn[] = [{ from: "cliente", text: "aceita pix?" }, { from: "naya", text: "Pix, cartão e dinheiro.", layer: "cerebro" }];
    for (const t of ["menu", "Menu", "voltar ao menu", "voltar pro menu", "menu principal", "opções"]) {
      expect(decideReply(t, history, k, s)).toMatchObject({ layer: "menu" });
    }
    // Só quando a mensagem é só isso: não atrapalha uma pergunta de verdade que só cita a palavra.
    expect(decideReply("aceita pix?", history, k, s)).toMatchObject({ layer: "cerebro" });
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

describe("opções próprias do menu", () => {
  it("aparecem depois das prontas e respondem o texto cadastrado", () => {
    const kk: Knowledge = { ...k, menuItems: [{ id: "p1", label: "Planos da academia", answer: "Mensal R$ 99 ou anual R$ 999." }] };
    const menu = decideReply("Oi!", [], kk, s);
    expect(menu.text).toContain("6️⃣ Planos da academia");
    const h: Turn[] = [{ from: "naya", text: menu.text, layer: "menu", menu: menu.menu }];
    expect(decideReply("6", h, kk, s)).toMatchObject({ layer: "cerebro", text: "Mensal R$ 99 ou anual R$ 999.", source: "Menu: Planos da academia" });
  });
  it("sem opções prontas marcadas, só as próprias aparecem; no máximo 9", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, label: `Opção ${i}`, answer: "ok" }));
    const menu = decideReply("Oi!", [], { ...k, menuItems: many }, { ...s, options: [] });
    expect(menu.menu).toHaveLength(9);
    expect(menu.text).toContain("1️⃣ Opção 0");
  });
});

describe("idiomas", () => {
  it("reconhece inglês e espanhol; na dúvida, português", () => {
    expect(detectLanguage("Hi, how much is the facial cleansing?")).toBe("en");
    expect(detectLanguage("Hola, ¿cuánto cuesta la limpieza?")).toBe("es");
    expect(detectLanguage("Oi, quanto custa a limpeza?")).toBe("pt");
    expect(detectLanguage("ok")).toBe("pt");
  });
  it("com o idioma liberado: IA responde no idioma; sem IA, menu traduzido e informação em português avisando", () => {
    const en = { ...s, languages: ["pt", "en"] as ("pt" | "en" | "es")[] };
    expect(decideReply("Hi, do you open on Saturday?", [], k, en)).toMatchObject({ layer: "ia", language: "en" });
    const noAi = { ...en, aiAvailable: false };
    const menu = decideReply("Hello!", [], k, noAi);
    expect(menu).toMatchObject({ layer: "menu", language: "en" });
    expect(menu.text).toContain("Book an appointment");
    const h: Turn[] = [{ from: "naya", text: menu.text, layer: "menu", menu: menu.menu, language: menu.language }];
    expect(decideReply("3", h, k, noAi).text).toContain("Here is the information (in Portuguese)");
    expect(decideReply("I want to talk to a person", [], k, noAi)).toMatchObject({ layer: "equipe", language: "en" });
  });
  it("sem IA: responde a pergunta em inglês ou espanhol pelo Cérebro, avisando que está em português", () => {
    const noAi = { ...s, aiAvailable: false, languages: ["pt", "en", "es"] as ("pt" | "en" | "es")[] };
    expect(decideReply("How much is the lymphatic drainage?", [], k, noAi)).toMatchObject({ layer: "dados", language: "en" });
    expect(decideReply("How much is the lymphatic drainage?", [], k, noAi).text).toContain("Drenagem linfática");
    expect(decideReply("Where are you located?", [], k, noAi).text).toContain("Rua das Flores, 123");
    expect(decideReply("Do you accept credit cards?", [], k, noAi)).toMatchObject({ layer: "cerebro", language: "en" });
    expect(decideReply("¿Dónde están ubicados?", [], k, noAi)).toMatchObject({ language: "es", text: expect.stringContaining("Aquí está la información") });
    expect(decideReply("¿A qué hora abren el sábado?", [], k, noAi).text).toContain(k.topics.horarios);
    expect(decideReply("Can I book an appointment?", [], k, noAi)).toMatchObject({ layer: "dados", language: "en" });
  });
  it("palavras de outros idiomas não confundem o português", () => {
    expect(decideReply("massagem nas costas", [], k, s).layer).not.toBe("dados");
  });
  it("idioma não liberado: segue em português como hoje", () => {
    expect(decideReply("Hello!", [], k, s)).toMatchObject({ layer: "menu" });
    expect(decideReply("Hello!", [], k, s).language).toBeUndefined();
    // Mesmo assim, a pergunta é entendida e respondida (em português).
    expect(decideReply("What are your opening hours?", [], k, { ...s, aiAvailable: false })).toMatchObject({ layer: "cerebro", text: k.topics.horarios });
  });
});

