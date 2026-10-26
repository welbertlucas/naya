// Pacote B, fatia 2: banco de modalidades, a Naya respondendo por elas (sem IA e com IA) e a tela. O texto das 32 é o revisado pelo dono (docs/MODALIDADES_BANCO_DESCRICOES.md).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BankPicker } from "@/components/modalidades-client";
import { type Brain, knowledgeChunks } from "@/lib/brain-data";
import { bankByKey, MODALITY_BANK, searchBank } from "@/lib/modalities";
import { decideReply, type Knowledge, type ReplySettings } from "@/lib/reply";

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));

const NOMES_DO_DONO = [
  "Musculação", "Treinamento funcional", "Pilates", "Cross training / CrossFit", "HIIT", "Alongamento", "Yoga", "Ginástica localizada", "Ginástica coletiva", "GAP", "Abdominal",
  "Circuito funcional", "Treinamento de mobilidade", "Treinamento de corrida", "Treinamento para idosos", "Spinning / Ciclismo indoor", "Jump", "Step", "FitDance", "Dança / Zumba",
  "Ballet fitness", "Boxe", "Muay Thai", "Jiu-jítsu", "Kickboxing", "Judô", "Capoeira", "Natação", "Hidroginástica", "Ginástica laboral", "Recovery / Recuperação física", "HYROX",
];

describe("banco de sugestões", () => {
  it("tem as 32 modalidades, com os nomes e a ordem da lista do dono", () => {
    expect(MODALITY_BANK.map((m) => m.name)).toEqual(NOMES_DO_DONO);
  });
  it("chaves únicas e bem formadas (a mesma regra da tabela); todo texto preenchido e dentro de 600 caracteres", () => {
    expect(new Set(MODALITY_BANK.map((m) => m.key)).size).toBe(32);
    for (const m of MODALITY_BANK) {
      expect(m.key, m.name).toMatch(/^[a-z][a-z0-9_]*$/);
      for (const campo of [m.what_is, m.purpose, m.benefits]) { expect(campo.length, m.name).toBeGreaterThan(20); expect(campo.length, m.name).toBeLessThanOrEqual(600); }
      expect(m.what_is[0], m.name).toBe(m.what_is[0].toUpperCase());
    }
  });
  it("sem promessa de resultado nem afirmação de tratamento nos textos", () => {
    const proibido = /(emagrec|queim\w+ (de )?calorias|garantid|garante|cura\b|curar|trata\w* (de )?(dor|doen)|previne|resultado garantido)/i;
    for (const m of MODALITY_BANK) for (const campo of [m.what_is, m.purpose, m.benefits]) expect(campo, m.name).not.toMatch(proibido);
  });
  it("HIIT, idosos e Recovery trazem o cuidado; as demais não", () => {
    expect(MODALITY_BANK.filter((m) => m.care).map((m) => m.name)).toEqual(["HIIT", "Treinamento para idosos", "Recovery / Recuperação física"]);
    expect(bankByKey("hiit")?.care).toMatch(/encaminha para a equipe/);
  });
  it("a busca acha por nome ou apelido, sem acento e sem diferenciar maiúsculas: CrossFit e Zumba", () => {
    expect(searchBank("crossfit").map((m) => m.name)).toEqual(["Cross training / CrossFit"]);
    expect(searchBank("ZUMBA").map((m) => m.name)).toEqual(["Dança / Zumba"]);
    expect(searchBank("danca").map((m) => m.name)).toContain("Dança / Zumba");
    expect(searchBank("judo").map((m) => m.name)).toEqual(["Judô"]);
    expect(searchBank("terceira idade").map((m) => m.name)).toEqual(["Treinamento para idosos"]);
    expect(searchBank("").length).toBe(32);
    expect(searchBank("xyzxyz")).toEqual([]);
  });
});

describe("a Naya responde pelas modalidades da empresa (sem IA)", () => {
  const settings: ReplySettings = { mode: "cerebro_primeiro", menu: true, options: [], greeting: null, aiAvailable: false };
  const k = (over: Partial<Knowledge> = {}): Knowledge => ({
    company: "Academia Exemplo", assistant: "Naya", topics: {}, faqs: [], offerings: [], bookingUrl: null,
    modalities: [
      { name: "Pilates", aliases: [], what_is: "Método de exercícios de baixo impacto.", purpose: "Trabalhar postura e flexibilidade.", benefits: "Costuma contribuir para a mobilidade.", care_note: null },
      { name: "HIIT", aliases: ["Treino intervalado"], what_is: "Treino intervalado de alta intensidade.", purpose: "Trabalhar o condicionamento.", benefits: "Pode ajudar na resistência.", care_note: "Encaminha para a equipe." },
      { name: "Cross training / CrossFit", aliases: ["CrossFit"], what_is: "Treino variado de alta intensidade.", purpose: null, benefits: null, care_note: null },
      { name: "Aula própria de Frevo", aliases: [], what_is: "Dança pernambucana.", purpose: "Cultura e movimento.", benefits: "Diversão.", care_note: null },
    ],
    ...over,
  });
  it("citada pelo nome, responde a descrição dela (dados da empresa)", () => {
    const r = decideReply("o que é pilates?", [], k(), settings);
    expect(r).toMatchObject({ layer: "dados", source: "Modalidades: Pilates" });
    expect(r.text).toBe("Pilates: Método de exercícios de baixo impacto. Trabalhar postura e flexibilidade. Costuma contribuir para a mobilidade.");
  });
  it("citada pelo apelido do banco (CrossFit) ou por uma parte do nome, e pela modalidade própria da empresa", () => {
    expect(decideReply("vocês têm crossfit?", [], k(), settings).text).toContain("Cross training / CrossFit: Treino variado");
    expect(decideReply("como é a aula de frevo", [], k(), settings).text).toContain("Dança pernambucana.");
  });
  it("modalidade com cuidado: anexa o aviso de saúde e oferece chamar a equipe", () => {
    const r = decideReply("como funciona o HIIT?", [], k(), settings);
    expect(r.text).toContain("HIIT: Treino intervalado de alta intensidade.");
    expect(r.text).toContain("condição de saúde, converse com a nossa equipe");
    expect(decideReply("o que é pilates?", [], k(), settings).text).not.toContain("condição de saúde");
  });
  it("'quais modalidades vocês têm?' lista só as cadastradas (o chamador já filtra as pausadas)", () => {
    const r = decideReply("quais modalidades vocês têm?", [], k(), settings);
    expect(r).toMatchObject({ layer: "dados", source: "Modalidades" });
    expect(r.text).toContain("• Pilates");
    expect(r.text).toContain("• Aula própria de Frevo");
  });
  it("preço e horário continuam respondidos pelos seus dados: 'quanto custa o pilates' vai ao catálogo, não à descrição", () => {
    const r = decideReply("quanto custa o pilates?", [], k({ offerings: [{ name: "Pilates", price: "R$ 150,00" }] }), settings);
    expect(r.source).toBe("Catálogo de serviços");
  });
  it("sem modalidades cadastradas, tudo como antes (nenhuma resposta de modalidade)", () => {
    const r = decideReply("o que é pilates?", [], k({ modalities: undefined }), settings);
    expect(r.source ?? "").not.toMatch(/Modalidades/);
    expect(decideReply("quais modalidades vocês têm?", [], k({ modalities: [] }), settings).source ?? "").not.toBe("Modalidades");
  });
  it("palavra que serve a várias modalidades não adivinha: 'ginástica' com duas ginásticas cadastradas não responde nenhuma", () => {
    const kk = k({ modalities: [
      { name: "Ginástica localizada", aliases: [], what_is: "Aula localizada.", purpose: null, benefits: null, care_note: null },
      { name: "Ginástica laboral", aliases: [], what_is: "Aula no trabalho.", purpose: null, benefits: null, care_note: null },
    ] });
    expect(decideReply("tem ginástica?", [], kk, settings).source ?? "").not.toMatch(/Modalidades/);
    expect(decideReply("tem ginástica laboral?", [], kk, settings).text).toContain("Aula no trabalho.");
  });
  it("'como funciona o HIIT?' é da modalidade, não do horário (a palavra 'funciona' é fraca); com palavra clara de horário, o horário responde", () => {
    const kk = k({ hoursText: "Segunda a sexta, 6h às 22h" });
    expect(decideReply("como funciona o HIIT?", [], kk, settings).source).toBe("Modalidades: HIIT");
    expect(decideReply("que horas o HIIT abre?", [], kk, settings).source).toBe("Quadro de horários");
    expect(decideReply("a academia funciona no domingo?", [], kk, settings).source).toBe("Quadro de horários");
  });
  it("palavra solta parecida não dispara: 'estepe' não é Step", () => {
    const kk = k({ modalities: [{ name: "Step", aliases: [], what_is: "Aula com plataforma.", purpose: null, benefits: null, care_note: null }] });
    expect(decideReply("preciso de um estepe", [], kk, settings).source ?? "").not.toMatch(/Modalidades/);
  });
});

describe("a Naya com IA vê as modalidades", () => {
  const brain = { answers: new Map(), faqs: [], documents: [], offerings: [], professionals: [], log: [], pending: [] } as unknown as Brain;
  it("um trecho com cada modalidade, e o cuidado vira instrução", () => {
    const c = knowledgeChunks(brain, undefined, [
      { name: "Pilates", what_is: "Método de baixo impacto.", purpose: "Postura.", benefits: "Mobilidade.", care_note: null, audience: "todos os níveis" },
      { name: "HIIT", what_is: "Treino intervalado.", purpose: null, benefits: null, care_note: "Encaminha para a equipe." },
    ]);
    expect(c).toHaveLength(1);
    expect(c[0].title).toBe("Modalidades oferecidas (cadastradas pela empresa)");
    expect(c[0].text).toContain("- Pilates (todos os níveis): Método de baixo impacto. Postura. Mobilidade.");
    expect(c[0].text).toContain("CUIDADO ao falar desta modalidade: Encaminha para a equipe.");
    expect(c[0].text.split("\n")).toHaveLength(2);
  });
  it("sem modalidades, os trechos ficam como antes", () => {
    expect(knowledgeChunks(brain)).toEqual([]);
    expect(knowledgeChunks(brain, undefined, [])).toEqual([]);
  });
});

describe("tela: seletor de sugestões", () => {
  const items = MODALITY_BANK.slice(0, 5).map((m) => ({ key: m.key, name: m.name, aliases: m.aliases, hint: m.what_is.slice(0, 40), care: !!m.care }));
  it("lista as sugestões como caixas ligadas ao formulário de adicionar, com a busca por nome ou apelido", () => {
    const h = renderToStaticMarkup(createElement(BankPicker, { items, formId: "form-banco" }));
    expect(h).toContain('aria-label="Buscar sugestão de modalidade"');
    expect(h).toContain('placeholder="Buscar sugestão: Zumba, CrossFit, Pilates…"');
    expect((h.match(/name="bank"/g) ?? []).length).toBe(5);
    expect(h).toContain('form="form-banco"');
  });
});
