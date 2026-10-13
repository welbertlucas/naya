// F10: aviso das mensagens que a fila desistiu de reprocessar. Banco simulado; nada real.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Record<string, unknown>[]>(), fail: false, metrics: vi.fn() }));
const rows = (t: string) => (h.tables.get(t) ?? h.tables.set(t, []).get(t)!);
function builder(table: string) {
  const st = { op: "select", payload: null as Row | null, filters: [] as ((r: Row) => boolean)[], head: false, limit: 999 };
  const run = () => {
    const hit = rows(table).filter((r) => st.filters.every((f) => f(r))).slice(0, st.limit);
    if (st.op === "update") hit.forEach((r) => Object.assign(r, st.payload));
    return hit;
  };
  const q: Record<string, unknown> = {
    select: (_c?: string, o?: { head?: boolean }) => { st.head = !!o?.head; return q; },
    update: (p: Row) => { st.op = "update"; st.payload = p; return q; },
    eq: (c: string, v: unknown) => { st.filters.push((r) => r[c] === v); return q; },
    in: (c: string, v: unknown[]) => { st.filters.push((r) => v.includes(r[c])); return q; },
    gte: (c: string, v: string) => { st.filters.push((r) => String(r[c]) >= v); return q; },
    order: () => q, limit: (n: number) => { st.limit = n; return q; },
    then: (ok: (v: unknown) => unknown) => { if (h.fail) return Promise.resolve({ data: null, error: { message: "sem tabela" }, count: null }).then(ok); const d = run(); return Promise.resolve({ data: st.head ? null : d, error: null, count: d.length }).then(ok); },
  };
  return q;
}
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder }) }));
vi.mock("@/lib/metrics", () => ({ alerts: h.metrics }));

import { countAbandonedInbound, listAbandonedInbound, markAbandonedHandled } from "@/lib/inbound-failures-view";
import { getAlerts } from "@/lib/alerts";

const A = "emp-a", B = "emp-b";
const recent = () => new Date(Date.now() - 3600000).toISOString();
const old = () => new Date(Date.now() - 40 * 86400000).toISOString();
const msg = { externalId: "evolution:1", from: { id: "5511", name: "Ana", phone: "5511999990000" }, chatId: "5511", kind: "texto", text: "Quero agendar" };
const fail = (id: string, client: string, status: string, created = recent()) => ({ id, client_id: client, channel_id: "ch-1", status, payload: msg, error: "banco fora do ar", attempts: 5, created_at: created });
const ZERO = { waiting: 0, detractors: 0, pending_approval: 0, unconfirmed_tomorrow: 0, team_tasks: 0, brain_pending: 0, rewards: 0, ai_budget_pct: null };

beforeEach(() => {
  h.tables.clear(); h.fail = false; h.metrics.mockReset().mockResolvedValue(ZERO);
  h.tables.set("channels", [{ id: "ch-1", client_id: A, kind: "whatsapp_gateway" }]);
  h.tables.set("inbound_failures", [fail("11111111-1111-1111-1111-111111111111", A, "desistiu"), fail("22222222-2222-2222-2222-222222222222", A, "pendente"), fail("33333333-3333-3333-3333-333333333333", B, "desistiu"), fail("44444444-4444-4444-4444-444444444444", A, "desistiu", old())]);
});

describe("F10: aviso das mensagens abandonadas", () => {
  it("conta só as abandonadas da empresa e dos últimos 30 dias (pendente ainda está sendo reprocessada)", async () => {
    expect(await countAbandonedInbound(A)).toBe(1);
    expect(await countAbandonedInbound(B)).toBe(1);
    expect(await countAbandonedInbound("emp-c")).toBe(0);
  });
  it("lista com canal, remetente e texto; nunca de outra empresa", async () => {
    expect(await listAbandonedInbound(A)).toEqual([{ id: "11111111-1111-1111-1111-111111111111", at: expect.any(String), channel: "whatsapp_gateway", name: "Ana", phone: "5511999990000", kind: "texto", text: "Quero agendar", error: "banco fora do ar", attempts: 5 }]);
  });
  it("tabela ausente: tudo vazio, sem erro", async () => {
    h.fail = true;
    expect(await countAbandonedInbound(A)).toBe(0);
    expect(await listAbandonedInbound(A)).toEqual([]);
  });
  it("'Já tratei' encerra a pendência e apaga o texto; não mexe em outra empresa nem em pendência ainda ativa", async () => {
    expect(await markAbandonedHandled(A, "33333333-3333-3333-3333-333333333333")).toBe(false); // da empresa B
    expect(await markAbandonedHandled(A, "22222222-2222-2222-2222-222222222222")).toBe(false); // ainda pendente
    expect(await markAbandonedHandled(A, "11111111-1111-1111-1111-111111111111")).toBe(true);
    expect(rows("inbound_failures")[0]).toMatchObject({ status: "resolvida", payload: {} });
    expect(await markAbandonedHandled(A, "11111111-1111-1111-1111-111111111111")).toBe(false); // já tratada
    expect(rows("inbound_failures")[2]).toMatchObject({ status: "desistiu", payload: msg });
  });
  it("sininho: aviso vermelho só para quem tem a permissão de conversas", async () => {
    const withPerm = await getAlerts(A, "emp", ["conversas"]);
    expect(withPerm[0]).toMatchObject({ key: "nao-recebidas", tone: "bad", count: 1, href: "/c/emp/conversas/nao-recebidas" });
    expect((await getAlerts(A, "emp", ["agenda"])).some((a) => a.key === "nao-recebidas")).toBe(false);
    expect((await getAlerts("emp-c", "emp", ["conversas"])).some((a) => a.key === "nao-recebidas")).toBe(false);
  });
});
