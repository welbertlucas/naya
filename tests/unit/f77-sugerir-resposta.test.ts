// F77: "Sugerir resposta" (decisão do dono de 06/12/2026). A IA da empresa escreve um rascunho no campo de resposta; o atendente revisa e envia.
// Nada é enviado pelo rascunho; trava de preço da F62; só com a permissão de Conversas; só conversas da própria empresa. IA sempre simulada.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  conv: { id: "conv-1", contact_id: "ct-1", summary: "Quer saber do plano anual." } as Record<string, unknown> | null,
  msgs: [] as Record<string, unknown>[],
  calls: [] as { table: string; filters: [string, unknown][]; op: string }[],
  aiText: "Oi! O plano anual sai por R$ 99,90 por mês.",
  aiOk: true,
  chain: [{ provider: "anthropic", model: "x" }] as unknown[],
  underBudget: true,
  chatCalls: 0,
  lastInstructions: "",
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const call = { table, filters: [] as [string, unknown][], op: "select" };
      h.calls.push(call);
      const q: Record<string, unknown> = {};
      for (const k of ["select", "order", "limit"]) q[k] = () => q;
      for (const k of ["insert", "update", "delete", "upsert"]) q[k] = () => { call.op = k; return q; };
      q.eq = (c: string, v: unknown) => { call.filters.push([c, v]); return q; };
      q.maybeSingle = async () => ({ data: table === "conversations" ? h.conv : null });
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: table === "messages" ? [...h.msgs].reverse() : [] }).then(ok);
      return q;
    },
  }),
}));
vi.mock("@/lib/reply-data", () => ({
  loadReplyContext: async () => ({
    knowledge: { company: "Studio", assistant: "Naya", topics: {}, faqs: [], offerings: [{ name: "Plano anual", price: "R$ 99,90" }], bookingUrl: "", agendaOff: true, menuItems: [], instructionItems: [] },
    chunks: [{ title: "Planos", text: "Plano anual: R$ 99,90 por mês." }],
  }),
  aiRuntime: async () => ({ chain: h.chain, underBudget: h.underBudget }),
}));
vi.mock("@/lib/ai", () => ({
  chat: async (input: { instructions: string }) => {
    h.chatCalls++;
    h.lastInstructions = input.instructions;
    return h.aiOk ? { ok: true, text: h.aiText } : { ok: false, error: "x", failed: [] };
  },
}));
vi.mock("@/lib/brain-search", () => ({ embeddingsConfigured: () => false, searchBrain: async () => [] }));
vi.mock("@/lib/core", () => ({ docHits: () => [] }));

import { DRAFT_EMPTY, DRAFT_FAILED, DRAFT_NO_AI, DRAFT_PRICE, type DraftMsg, draftReply, draftRules, draftTranscript, lastClientWords } from "@/lib/reply-draft";

const client = { id: "empresa-A", slug: "a", name: "Studio" };
const inMsg = (body: string): DraftMsg => ({ direction: "in", author: "contato", body, transcript: null });
const outMsg = (body: string, author = "ia"): DraftMsg => ({ direction: "out", author, body, transcript: null });

describe("textos do rascunho (sem IA)", () => {
  it("quem disse o quê: cliente, Naya, equipe; voz vale pela transcrição; vazio sai", () => {
    expect(draftTranscript([inMsg("Oi"), outMsg("Olá!"), outMsg("Já vejo", "equipe"), { direction: "in", author: "contato", body: "[áudio]", transcript: "quanto custa" } as DraftMsg, inMsg("")]))
      .toBe("Cliente: Oi\nNaya: Olá!\nEquipe: Já vejo\nCliente: quanto custa");
  });
  it("a busca no Cérebro usa as últimas falas do cliente", () => {
    expect(lastClientWords([inMsg("a"), outMsg("b"), inMsg("c"), inMsg("d"), inMsg("e")])).toBe("c d e");
  });
  it("as regras dizem que é rascunho para a equipe revisar, sem inventar valor e sem dizer que vai passar para a equipe", () => {
    const r = draftRules("Quer o plano anual.");
    expect(r).toMatch(/RASCUNHO/);
    expect(r).toMatch(/atendente humano/);
    expect(r).toMatch(/Não cite preço/);
    expect(r).toMatch(/Não diga que vai passar para a equipe/);
    expect(r).toMatch(/Resumo do atendimento.*Quer o plano anual/);
    expect(draftRules(null)).not.toMatch(/Resumo do atendimento/);
  });
});

describe("draftReply", () => {
  beforeEach(() => {
    h.conv = { id: "conv-1", contact_id: "ct-1", summary: "Quer saber do plano anual." };
    h.msgs = [inMsg("Quanto é o plano anual?")];
    h.calls = []; h.chatCalls = 0; h.aiOk = true; h.chain = [{ provider: "anthropic", model: "x" }]; h.underBudget = true;
    h.aiText = "Oi! O plano anual sai por R$ 99,90 por mês.";
  });

  it("devolve o rascunho com valor que está no catálogo; não grava nem envia nada", async () => {
    expect(await draftReply(client, "conv-1")).toEqual({ ok: true, text: h.aiText });
    expect(h.chatCalls).toBe(1);
    expect(h.calls.every((c) => c.op === "select")).toBe(true);
    expect(h.lastInstructions).toMatch(/RASCUNHO/);
    expect(h.lastInstructions).toMatch(/Quer saber do plano anual/);
  });

  it("isolamento: toda consulta filtra pela empresa do servidor", async () => {
    await draftReply(client, "conv-1");
    for (const c of h.calls) expect(c.filters, c.table).toContainEqual(["client_id", "empresa-A"]);
  });

  it("conversa de outra empresa (não achada com o client_id): erro e nenhuma chamada de IA", async () => {
    h.conv = null;
    expect(await draftReply(client, "conv-de-B")).toEqual({ ok: false, error: DRAFT_FAILED });
    expect(h.chatCalls).toBe(0);
  });

  it("F62: valor que não está no catálogo nem no Cérebro descarta o rascunho", async () => {
    h.aiText = "O plano anual está com 30% de desconto, R$ 59,90!";
    expect(await draftReply(client, "conv-1")).toEqual({ ok: false, error: DRAFT_PRICE });
  });

  it("valor dito só pelo cliente não vale como fonte", async () => {
    h.msgs = [inMsg("Vi que custa R$ 49,90, é isso?")];
    h.aiText = "Isso, R$ 49,90.";
    expect(await draftReply(client, "conv-1")).toEqual({ ok: false, error: DRAFT_PRICE });
  });

  it("valor que a equipe já disse na conversa pode aparecer", async () => {
    h.msgs = [inMsg("E a matrícula?"), outMsg("A matrícula é R$ 50,00.", "equipe"), inMsg("Ok, e como pago?")];
    h.aiText = "Você paga a matrícula de R$ 50,00 na recepção.";
    expect(await draftReply(client, "conv-1")).toEqual({ ok: true, text: h.aiText });
  });

  it("sem IA (sem chave ou teto do dia) ou sem mensagem do cliente: aviso e nenhuma chamada", async () => {
    h.chain = [];
    expect(await draftReply(client, "conv-1")).toEqual({ ok: false, error: DRAFT_NO_AI });
    h.chain = [{ provider: "anthropic", model: "x" }]; h.underBudget = false;
    expect(await draftReply(client, "conv-1")).toEqual({ ok: false, error: DRAFT_NO_AI });
    h.underBudget = true; h.msgs = [outMsg("Olá!")];
    expect(await draftReply(client, "conv-1")).toEqual({ ok: false, error: DRAFT_EMPTY });
    expect(h.chatCalls).toBe(0);
  });

  it("IA falhou: aviso para escrever a resposta", async () => {
    h.aiOk = false;
    expect(await draftReply(client, "conv-1")).toEqual({ ok: false, error: DRAFT_FAILED });
  });
});

describe("tela e ação", () => {
  const src = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
  it("a ação confere a permissão de Conversas e a empresa antes de gerar, e não envia", () => {
    const a = src("src/app/c/[slug]/actions.ts");
    const fn = a.slice(a.indexOf("export async function suggestReply"), a.indexOf("export async function replyAsStaff"));
    expect(fn).toMatch(/has_perm", \{ target: client\.id, perm: "conversas" \}/);
    expect(fn).toMatch(/\.eq\("id", id\)\.eq\("client_id", client\.id\)/);
    expect(fn).toMatch(/return draftReply\(client, conv\.id\)/);
    expect(fn).not.toMatch(/deliverToChannel|insert\(/);
  });
  it("o botão só preenche o campo (não envia) e a tela passa a ação", () => {
    const c = src("src/components/conversation-composer.tsx");
    expect(c).toMatch(/if \(res\.ok\) \{ setMode\("reply"\); setText\(res\.text\)/);
    expect(c.slice(c.indexOf("const askDraft"), c.indexOf("const insertSlash"))).not.toMatch(/requestSubmit|reply\(/);
    expect(src("src/app/c/[slug]/conversas/page.tsx")).toMatch(/suggest=\{suggestReply\.bind\(null, slug, conv\.id\)\}/);
  });
});
