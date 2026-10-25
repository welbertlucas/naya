// Onboarding Inteligente (F1), fatia 1: o registro de perguntas por segmento. Guarda a consistência do registro com o questionário atual e com a matriz do desenho,
// e prova que a Naya passa a usar as respostas das chaves novas SEM mudar nada para quem só tem as 20 chaves atuais.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { QUESTIONS, SECTIONS } from "@/lib/brain";
import { ACADEMIA, TEMPLATES, templateQuestions } from "@/lib/brain-templates";

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/safe-fetch", () => ({ getPinned: async () => ({}), resolvePublic: async () => ({}) }));

const todas = templateQuestions(ACADEMIA);
const contar = <T,>(xs: T[], f: (x: T) => string) => xs.reduce<Record<string, number>>((m, x) => ({ ...m, [f(x)]: (m[f(x)] ?? 0) + 1 }), {});

describe("registro do modelo academia", () => {
  it("tem 8 seções e 42 perguntas, com ids e chaves únicos e bem formados", () => {
    expect(ACADEMIA.sections).toHaveLength(8);
    expect(todas).toHaveLength(42);
    expect(new Set(todas.map((x) => x.id)).size).toBe(42);
    expect(todas.every((x) => /^[A-Z]\d{2}$/.test(x.id))).toBe(true);
    const chaves = todas.map((x) => x.key).filter((k): k is string => k !== null);
    expect(new Set(chaves).size).toBe(chaves.length);
    expect(chaves.every((k) => /^[a-z][a-z0-9_]*$/.test(k))).toBe(true);
    expect(todas.filter((x) => x.key === null).map((x) => x.id)).toEqual(["F01"]); // só a FAQ não tem chave (sem unicidade no banco)
    expect(todas.every((x) => x.label.trim().length > 5 && x.hint.trim().length > 10)).toBe(true);
  });
  it("as contagens batem com a matriz: classes 4/13/25, obrigatoriedade 17/12/13, confirmação 23/19", () => {
    expect(contar(todas, (x) => x.kind)).toEqual({ reutilizada: 4, adaptada: 13, nova: 25 });
    expect(contar(todas, (x) => x.required)).toEqual({ essencial: 17, condicional: 12, opcional: 13 });
    expect(contar(todas, (x) => x.confirmation)).toEqual({ reforcada: 23, padrao: 19 });
  });
  it("as 16 chaves que já existem no questionário atual têm a mesma camada; as demais são chaves novas", () => {
    const atuais = new Map(QUESTIONS.map((x) => [x.key, x.layer]));
    const existentes = todas.filter((x) => x.key && atuais.has(x.key));
    expect(existentes).toHaveLength(16);
    for (const x of existentes) expect(atuais.get(x.key!), x.key!).toBe(x.layer);
    // reutilizada e adaptada = existe hoje; nova = não existe
    for (const x of todas.filter((y) => y.key)) expect(atuais.has(x.key!), `${x.id} ${x.key}`).toBe(x.kind !== "nova");
  });
  it("não pergunta o que foi decidido não perguntar: nome da IA (a Naya é fixa) e os itens de agendamento", () => {
    const chaves = new Set(todas.map((x) => x.key));
    for (const k of ["nome_ia", "como_agendar", "atraso", "preparo"]) expect(chaves.has(k), k).toBe(false);
  });
  it("o conjunto do questionário atual continua com 20 perguntas e peso 30 (a maturidade não muda, D4)", () => {
    expect(QUESTIONS).toHaveLength(20);
    expect(QUESTIONS.reduce((s, x) => s + (x.weight ?? 1), 0)).toBe(30);
    expect(SECTIONS).toHaveLength(5);
  });
  it("a matriz do desenho lista exatamente os mesmos ids e a mesma contagem", () => {
    const doc = readFileSync(join(process.cwd(), "docs", "ONBOARDING_MODELO_ACADEMIA_PERGUNTAS.md"), "utf8");
    const ids = [...doc.matchAll(/^\| ([A-Z]\d{2}) \|/gm)].map((m) => m[1]);
    // a tabela de risco de dado pessoal também começa com ids; a matriz é a primeira ocorrência de cada um
    expect([...new Set(ids)].sort()).toEqual(todas.map((x) => x.id).sort());
    expect(doc).toContain("**42 perguntas**");
  });
});

describe("a Naya usa as respostas das chaves novas", () => {
  const brain = (answers: Record<string, string>) => ({
    answers: new Map(Object.entries(answers).map(([key, answer]) => [key, { id: key, key, answer, updated_at: "2026-10-24" }])),
    faqs: [], documents: [], offerings: [], professionals: [], log: [], pending: [],
  });
  it("uma resposta de chave nova vira trecho do conhecimento, com o título da seção e da pergunta", async () => {
    const { knowledgeChunks } = await import("@/lib/brain-data");
    const chunks = knowledgeChunks(brain({ trancamento: "Pode trancar por até 90 dias com aviso de 7 dias." }) as never);
    expect(chunks).toEqual([{ title: "Regras da casa · Trancamento", text: "Pode trancar por até 90 dias com aviso de 7 dias." }]);
  });
  it("quem só tem as chaves atuais fica exatamente como antes (mesmos trechos, mesma ordem)", async () => {
    const { knowledgeChunks } = await import("@/lib/brain-data");
    const chunks = knowledgeChunks(brain({ sobre: "Academia de bairro.", horarios: "Seg a sex, 6h às 22h." }) as never);
    expect(chunks.map((c) => c.title)).toEqual(["A empresa · O que a empresa faz?", "A empresa · Horário de funcionamento"]);
  });
  it("chave existente não duplica, e resposta em branco ou de chave desconhecida é ignorada", async () => {
    const { knowledgeChunks } = await import("@/lib/brain-data");
    const chunks = knowledgeChunks(brain({ sobre: "X", picos: "   ", qualquer_coisa: "ignorada" }) as never);
    expect(chunks.map((c) => c.title)).toEqual(["A empresa · O que a empresa faz?"]);
  });
  it("todas as chaves do registro são alcançadas (nenhuma fica invisível para a Naya)", async () => {
    const { knowledgeChunks } = await import("@/lib/brain-data");
    const respostas = Object.fromEntries(TEMPLATES.flatMap((t) => templateQuestions(t)).filter((x) => x.key).map((x) => [x.key!, `resposta ${x.key}`]));
    const chunks = knowledgeChunks(brain(respostas) as never);
    expect(chunks).toHaveLength(Object.keys(respostas).length);
  });
});
