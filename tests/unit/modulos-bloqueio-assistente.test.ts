// Barra "Peça para a Naya" com a Agenda desligada: nenhum pedido da área é atendido, a IA não recebe as ferramentas e a ação preparada não executa.
import { beforeEach, describe, expect, it, vi } from "vitest";

const CID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const h = vi.hoisted(() => ({
  blocked: [] as string[], confirmBlocked: false, applied: 0, aiBlockedArg: undefined as unknown, aiCalled: 0, rows: [] as unknown[],
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, neq: () => q, in: () => q, gt: () => q, gte: () => q, lt: () => q, is: () => q, order: () => q, limit: () => q,
        maybeSingle: async () => ({ data: { id: CID, slug: "empresa", name: "Empresa" } }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: h.rows, error: null }).then(ok),
      };
      return q;
    },
    rpc: async () => ({ data: "Equipe", error: null }),
  }),
}));
vi.mock("@/lib/module-access-data", () => ({
  moduleBlockedPerms: async () => h.blocked,
  permBlockedByModule: async () => h.confirmBlocked,
}));
vi.mock("@/lib/data", () => ({ myPerms: async () => ["*"] }));
vi.mock("@/lib/brain-data", () => ({ loadBrain: async () => ({}), knowledgeChunks: () => [] }));
vi.mock("@/lib/ai-budget", () => ({ budgetNotice: () => "" }));
vi.mock("@/lib/reply-data", () => ({ aiRuntime: async () => ({ assistantAI: true, chain: [{ provider: "openai", model: "m" }], underBudget: true, blocked: false }) }));
vi.mock("@/lib/assistant-ai", () => ({
  applyAction: async () => { h.applied++; return { ok: true, message: "Feito" }; },
  runAssistantAI: async (_ctx: unknown, _c: string, _chain: unknown, _n: unknown, blocked: unknown) => { h.aiCalled++; h.aiBlockedArg = blocked; return { answer: "ok", pending: [], by: null }; },
}));

const MSG = "Este módulo não está ativo para a sua empresa. Para ativar, fale com a equipe Naya.";
const client = { id: CID, slug: "empresa", name: "Empresa" };
beforeEach(() => { h.blocked = []; h.confirmBlocked = false; h.applied = 0; h.aiBlockedArg = undefined; h.aiCalled = 0; h.rows = []; });

describe("runCommand com a Agenda bloqueada", () => {
  it("pedidos da Agenda (ver, livres, faltas, agendar, desmarcar, abrir) recebem o aviso do módulo", async () => {
    const { runCommand } = await import("@/lib/assistant");
    for (const text of ["agenda de amanhã", "quem está livre sexta às 10h?", "quem faltou", "agende a Carla terça às 15h com a Ana", "desmarcar a Carla", "abrir agenda"]) {
      const r = await runCommand(client, text, ["agenda"]);
      expect(r.answer, text).toBe(MSG);
      expect(r.understood, text).toBe(true);
      expect(r.actions, text).toEqual([]);
    }
  });
  it("outras áreas continuam atendidas, e sem bloqueio a Agenda também", async () => {
    const { runCommand } = await import("@/lib/assistant");
    const open = await runCommand(client, "abrir conversas", ["agenda"]);
    expect(open.answer).toContain("Abrindo");
    const agenda = await runCommand(client, "agenda de amanhã", []);
    expect(agenda.answer).not.toBe(MSG);
  });
});

describe("askAssistant e confirmAssistantAction", () => {
  const form = (command: string) => { const f = new FormData(); f.set("command", command); f.set("slug", "empresa"); return f; };
  it("repassa as permissões bloqueadas ao comando e à IA (que não recebe as ferramentas da área)", async () => {
    h.blocked = ["agenda"];
    const { askAssistant } = await import("@/app/c/[slug]/assistant-actions");
    const r = await askAssistant(null, form("agenda de amanhã"));
    expect(r?.answer).toBe(MSG);
    expect(h.aiCalled).toBe(0); // o pedido da Agenda já foi respondido, sem gastar IA
    await askAssistant(null, form("uma pergunta qualquer sobre a empresa"));
    expect(h.aiCalled).toBe(1);
    expect(h.aiBlockedArg).toEqual(["agenda"]);
  });
  it("a ação preparada (agendar ou desmarcar) NÃO executa com o módulo desligado, nem se foi preparada antes", async () => {
    const { confirmAssistantAction } = await import("@/app/c/[slug]/assistant-actions");
    h.confirmBlocked = true;
    expect(await confirmAssistantAction("empresa", { kind: "desmarcar", label: "Desmarcar", appointmentId: "a1" })).toEqual({ ok: false, message: MSG });
    expect(h.applied).toBe(0);
    h.confirmBlocked = false;
    expect(await confirmAssistantAction("empresa", { kind: "desmarcar", label: "Desmarcar", appointmentId: "a1" })).toEqual({ ok: true, message: "Feito" });
    expect(h.applied).toBe(1);
  });
});
