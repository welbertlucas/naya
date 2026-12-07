// F58: a barra "Peça para a Naya" só mostra dados de uma área a quem tem a permissão dela, como as telas,
// e a IA da barra só recebe as ferramentas que a pessoa pode usar (a mesma regra do MCP).
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ tools: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, neq: () => q, in: () => q, gt: () => q, gte: () => q, lt: () => q, lte: () => q, not: () => q, or: () => q, is: () => q, order: () => q, limit: () => q, range: () => q,
        maybeSingle: async () => ({ data: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok),
      };
      return q;
    },
    rpc: async () => ({ data: [], error: null }),
  }),
}));
vi.mock("@/lib/metrics", () => ({ waitingReply: async () => [], panelSummary: async () => ({}) }));
vi.mock("@/lib/brain-data", () => ({ loadBrain: async () => ({}), knowledgeChunks: () => [] }));
vi.mock("@/lib/pending-actions", () => ({ createPendingAction: async () => ({ id: "p1" }) }));
vi.mock("@/lib/ai", () => ({
  chat: async (a: { tools: Record<string, unknown> }) => { h.tools = Object.keys(a.tools).sort(); return { ok: true, text: "ok", provider: "openai", failed: [] }; },
}));

const { runCommand, noAccessTo } = await import("@/lib/assistant");
const { runAssistantAI } = await import("@/lib/assistant-ai");
const { toolAllowed, toolBlocked } = await import("@/lib/tool-perms");
const client = { id: "c1", slug: "a", name: "A" };
beforeEach(() => { h.tools = []; });

describe("F58: pedidos escritos na barra", () => {
  it("sem Conversas, não mostra quem espera resposta", async () => {
    const r = await runCommand(client, "quem está esperando resposta?", [], ["clientes"]);
    expect(r.answer).toBe(noAccessTo("Conversas"));
  });
  it("sem Contatos, não mostra aniversários", async () => {
    const r = await runCommand(client, "aniversariantes da semana", [], ["conversas"]);
    expect(r.answer).toBe(noAccessTo("Contatos"));
  });
  it("sem nenhuma permissão do Dashboard, não mostra o resumo", async () => {
    const r = await runCommand(client, "resumo de hoje", [], ["cerebro", "configuracoes"]);
    expect(r.answer).toBe(noAccessTo("Dashboard"));
  });
  it("com a permissão da área (ou dono), o pedido segue", async () => {
    for (const [text, perms] of [["quem está esperando resposta?", ["conversas"]], ["aniversariantes da semana", ["clientes"]], ["resumo de hoje", ["conversas"]], ["resumo de hoje", ["*"]]] as const) {
      const r = await runCommand(client, text, [], [...perms]);
      expect(r.answer, text).not.toMatch(/não tem acesso/);
    }
  });
  it("sem a Agenda, os pedidos da Agenda continuam recusados", async () => {
    const r = await runCommand(client, "agenda de amanhã", [], ["conversas"]);
    expect(r.answer).toMatch(/não tem acesso à agenda/);
  });
});

describe("F58: ferramentas da IA da barra", () => {
  const ctx = { supabase: {} as never, client };
  const chain = [{ provider: "openai" as const, model: "m" }];
  it("quem só tem Cérebro não recebe ferramentas de Conversas, Contatos, Agenda nem resumo", async () => {
    await runAssistantAI(ctx, "oi", chain, null, [], ["cerebro"]);
    for (const t of ["esperando_resposta", "buscar_contato", "aniversarios", "resumo", "ver_agenda", "propor_agendamento"]) expect(h.tools, t).not.toContain(t);
    expect(h.tools).toContain("consultar_cerebro");
  });
  it("com Conversas, recebe quem espera resposta e o resumo; dono recebe tudo", async () => {
    await runAssistantAI(ctx, "oi", chain, null, [], ["conversas"]);
    expect(h.tools).toContain("esperando_resposta");
    expect(h.tools).toContain("resumo");
    expect(h.tools).not.toContain("buscar_contato");
    await runAssistantAI(ctx, "oi", chain, null, [], ["*"]);
    expect(h.tools).toContain("buscar_contato");
    expect(h.tools).toContain("aniversarios");
  });
  it("regras: lista basta uma; módulo desligado só tira a ferramenta se tirar todas as permissões dela", () => {
    expect(toolAllowed(["conversas", "agenda"], ["agenda"])).toBe(true);
    expect(toolAllowed("clientes", ["conversas"])).toBe(false);
    expect(toolAllowed(null, [])).toBe(true);
    expect(toolBlocked(["conversas", "radar"], ["radar"])).toBe(false);
    expect(toolBlocked("agenda", ["agenda"])).toBe(true);
  });
});
