// Leitura e reabertura das tarefas canceladas por módulo desligado (banco simulado, sem rede).
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
  updated: [] as { patch: unknown; ids: string[]; filters: [string, unknown][] }[],
  events: [] as unknown[],
  updateReturn: null as null | ((ids: string[]) => string[]),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let patch: unknown = null; let ids: string[] = []; const filters: [string, unknown][] = []; let range: [number, number] | null = null;
      const q: Record<string, unknown> = {
        select: () => q,
        order: () => q,
        range: (a: number, b: number) => { range = [a, b]; return q; },
        eq: (c: string, v: unknown) => { filters.push([c, v]); return q; },
        in: (_c: string, v: string[]) => { ids = v; return q; },
        update: (p: unknown) => { patch = p; return q; },
        insert: async (row: unknown) => { if (table === "client_module_events") h.events.push(row); return { error: null }; },
        then: (ok: (v: unknown) => unknown) => {
          if (patch) { h.updated.push({ patch, ids, filters }); return Promise.resolve({ data: (h.updateReturn ? h.updateReturn(ids) : ids).map((id) => ({ id })), error: null }).then(ok); }
          const [a, b] = range ?? [0, 999];
          return Promise.resolve({ data: h.rows.slice(a, b + 1), error: null }).then(ok);
        },
      };
      return q;
    },
  }),
}));

import { applyAgendaReconcile, previewAgendaReconcile } from "@/lib/module-reconcile-data";

const future = new Date(Date.now() + 86400000).toISOString();
const past = new Date(Date.now() - 86400000).toISOString();
const r = (id: string, due: string, a = { kind: "lembrete", active: true, archived_at: null as string | null }) => ({ id, due_at: due, automations: a });

beforeEach(() => { h.rows = []; h.updated = []; h.events = []; h.updateReturn = null; });

describe("previewAgendaReconcile", () => {
  it("classifica as tarefas canceladas (aceita a relação como objeto ou lista)", async () => {
    h.rows = [r("a", future), { id: "b", due_at: past, automations: [{ kind: "confirmacao", active: true, archived_at: null }] }, r("c", future, { kind: "falta", active: false, archived_at: null })];
    const p = await previewAgendaReconcile("c1");
    expect(p).toMatchObject({ reopen: ["a"], pastDue: 1, inactive: 1, total: 3 });
  });
  it("lê todas as páginas quando há mais de mil", async () => {
    h.rows = Array.from({ length: 1500 }, (_, i) => r(`id${i}`, future));
    expect((await previewAgendaReconcile("c1")).total).toBe(1500);
  });
});

describe("applyAgendaReconcile", () => {
  it("reabre só o plano, com a guarda status/motivo no UPDATE, e registra o evento", async () => {
    h.rows = [r("a", future), r("b", past)];
    const out = await applyAgendaReconcile("c1", "u1");
    expect(out.reopened).toBe(1);
    expect(h.updated).toHaveLength(1);
    expect(h.updated[0].patch).toEqual({ status: "agendado", reason: null });
    expect(h.updated[0].ids).toEqual(["a"]);
    expect(h.updated[0].filters).toEqual(expect.arrayContaining([["client_id", "c1"], ["status", "cancelado"], ["reason", "modulo_desligado"]]));
    expect(h.events).toEqual([{ client_id: "c1", module_key: "agenda", action: "reconciled", by_user: "u1", summary: { reopened: 1, past_due: 1, inactive: 0, total: 2, by_kind: { lembrete: 1 } } }]);
  });
  it("conta o que de fato mudou (tarefa que mudou no meio do caminho não conta)", async () => {
    h.rows = [r("a", future), r("b", future)];
    h.updateReturn = (ids) => ids.filter((i) => i !== "b");
    expect((await applyAgendaReconcile("c1", "u1")).reopened).toBe(1);
  });
  it("sem nada a reabrir não faz UPDATE, mas registra a conferência", async () => {
    h.rows = [r("b", past)];
    expect((await applyAgendaReconcile("c1", "u1")).reopened).toBe(0);
    expect(h.updated).toEqual([]);
    expect(h.events).toHaveLength(1);
  });
  it("reabre em lotes de 200", async () => {
    h.rows = Array.from({ length: 450 }, (_, i) => r(`id${i}`, future));
    await applyAgendaReconcile("c1", "u1");
    expect(h.updated.map((u) => u.ids.length)).toEqual([200, 200, 50]);
  });
});
