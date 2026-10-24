// Barra "Peça para a Naya": pedidos da Agenda sem a permissão "agenda" recebem um aviso claro (e não "nada marcado"), depois do M3 (o banco não devolve as linhas).
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ hasAgenda: true, rpcs: [] as { fn: string; args: unknown }[], reads: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, neq: () => q, in: () => q, gt: () => q, gte: () => q, lt: () => q, is: () => q, order: () => q, limit: () => q, ilike: () => q,
        maybeSingle: async () => ({ data: null }),
        then: (ok: (v: unknown) => unknown) => { h.reads++; return Promise.resolve({ data: [], error: null }).then(ok); },
      };
      return q;
    },
    rpc: async (fn: string, args: unknown) => { h.rpcs.push({ fn, args }); return { data: fn === "has_perm" ? h.hasAgenda : [], error: null }; },
  }),
}));
vi.mock("@/lib/brain-data", () => ({ loadBrain: async () => ({}), knowledgeChunks: () => [] }));
vi.mock("@/lib/metrics", () => ({ panelSummary: async () => ({ conversations: 0, ai_only_rate: null, booked: 0, attended: 0, no_show: 0, new_contacts: 0, nps: null }) }));

const client = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", slug: "empresa", name: "Empresa" };
const PEDIDOS_DA_AGENDA = ["agenda de amanhã", "quem está livre sexta às 10h?", "quem faltou", "agende a Carla terça às 15h com a Ana", "desmarcar a Carla", "abrir agenda"];
beforeEach(() => { h.hasAgenda = true; h.rpcs = []; h.reads = 0; });

describe("runCommand sem a permissão agenda", () => {
  it("todo pedido da Agenda recebe o aviso de acesso, sem consultar a Agenda nem agir", async () => {
    const { runCommand, NO_ACCESS_MESSAGE } = await import("@/lib/assistant");
    h.hasAgenda = false;
    for (const text of PEDIDOS_DA_AGENDA) {
      const r = await runCommand(client, text, []);
      expect(r.answer, text).toBe(NO_ACCESS_MESSAGE);
      expect(r.understood, text).toBe(true);
      expect(r.actions, text).toEqual([]);
      expect(r.link, text).toBeUndefined();
    }
    expect(h.reads).toBe(0);
    expect(h.rpcs.every((r) => r.fn === "has_perm")).toBe(true);
    expect(h.rpcs[0].args).toEqual({ target: client.id, perm: "agenda" });
  });
  it("com a permissão, os pedidos seguem como antes (a Agenda é consultada)", async () => {
    const { runCommand, NO_ACCESS_MESSAGE } = await import("@/lib/assistant");
    h.hasAgenda = true;
    const r = await runCommand(client, "agenda de amanhã", []);
    expect(r.answer).not.toBe(NO_ACCESS_MESSAGE);
    expect(r.answer).toContain("Nada marcado");
    expect(h.reads).toBeGreaterThan(0);
  });
  it("outras áreas não são afetadas e nem consultam a permissão da Agenda", async () => {
    const { runCommand, NO_ACCESS_MESSAGE } = await import("@/lib/assistant");
    h.hasAgenda = false;
    const open = await runCommand(client, "abrir conversas", []);
    expect(open.answer).toContain("Abrindo");
    const resumo = await runCommand(client, "resumo da semana", []);
    expect(resumo.answer).not.toBe(NO_ACCESS_MESSAGE);
    expect(h.rpcs.filter((r) => r.fn === "has_perm")).toHaveLength(0);
  });
  it("o módulo desligado continua tendo prioridade: a mensagem é a do módulo", async () => {
    const { runCommand, NO_ACCESS_MESSAGE } = await import("@/lib/assistant");
    h.hasAgenda = false;
    const r = await runCommand(client, "agenda de amanhã", ["agenda"]);
    expect(r.answer).not.toBe(NO_ACCESS_MESSAGE);
    expect(r.answer).toContain("módulo");
  });
});
