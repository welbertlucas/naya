// F47 (fatia 1): aviso "WhatsApp por QR Code desconectado" na Central de avisos. Banco simulado; nada real.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Row[]>(), fail: false, throws: false, queries: [] as string[], metrics: vi.fn() }));
function builder(table: string) {
  const st = { filters: [] as ((r: Row) => boolean)[], desc: [] as string[] };
  const q: Record<string, unknown> = {
    select: () => q,
    eq: (c: string, v: unknown) => { st.desc.push(`${c}=${String(v)}`); st.filters.push((r) => r[c] === v); return q; },
    neq: (c: string, v: unknown) => { st.desc.push(`${c}!=${String(v)}`); st.filters.push((r) => r[c] !== v); return q; },
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
      h.queries.push(`${table}: ${st.desc.join(" & ")}`);
      if (h.throws) return Promise.reject(new Error("rede caiu")).then(ok, bad);
      if (h.fail) return Promise.resolve({ data: null, error: { message: "sem tabela" }, count: null }).then(ok);
      const hit = (h.tables.get(table) ?? []).filter((r) => st.filters.every((f) => f(r)));
      return Promise.resolve({ data: null, error: null, count: hit.length }).then(ok);
    },
  };
  return q;
}
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder }) }));
vi.mock("@/lib/metrics", () => ({ alerts: h.metrics }));

import { getAlerts } from "@/lib/alerts";
import { countGatewayNotConnected } from "@/lib/gateway/disconnected-view";

const A = "emp-a", B = "emp-b";
const ZERO = { waiting: 0, detractors: 0, pending_approval: 0, unconfirmed_tomorrow: 0, team_tasks: 0, brain_pending: 0, rewards: 0, ai_budget_pct: null };
const ch = (id: string, client: string, status: string, extra: Row = {}) => ({ id, client_id: client, kind: "whatsapp_gateway", active: true, status, ...extra });
const key = (list: { key: string }[]) => list.map((a) => a.key);

beforeEach(() => {
  h.fail = false; h.throws = false; h.queries.length = 0; h.metrics.mockReset().mockResolvedValue(ZERO);
  h.tables.clear();
  h.tables.set("channels", [ch("a1", A, "desconectado"), ch("b1", B, "conectado"), ch("b2", B, "erro")]);
});

describe("F47: aviso de WhatsApp por QR Code desconectado", () => {
  it("empresa com o canal desconectado vê o aviso vermelho, com link para Canais", async () => {
    const list = await getAlerts(A, "emp", ["configuracoes"]);
    expect(list.find((a) => a.key === "whatsapp-qr")).toMatchObject({ tone: "bad", count: 1, href: "/c/emp/configuracoes/canais", title: expect.stringMatching(/desconectado/i) });
    expect(list[0].key).toBe("whatsapp-qr"); // vermelho vem primeiro
  });
  it("conta cada canal fora do ar (desconectado ou com erro); conectado não conta", async () => {
    expect(await countGatewayNotConnected(A)).toBe(1);
    expect(await countGatewayNotConnected(B)).toBe(1); // só o b2 (erro); o b1 está conectado
    h.tables.get("channels")!.push(ch("b3", B, "desconectado"));
    expect(await countGatewayNotConnected(B)).toBe(2);
  });
  it("tudo conectado: sem aviso", async () => {
    h.tables.set("channels", [ch("a1", A, "conectado")]);
    expect(key(await getAlerts(A, "emp", ["configuracoes"]))).not.toContain("whatsapp-qr");
  });
  it("isolamento: o canal desconectado de outra empresa nunca aparece (nem conta) para esta", async () => {
    h.tables.set("channels", [ch("b1", B, "desconectado")]);
    expect(await countGatewayNotConnected(A)).toBe(0);
    expect(key(await getAlerts(A, "emp", ["configuracoes"]))).not.toContain("whatsapp-qr");
    expect(await countGatewayNotConnected("emp-sem-canal")).toBe(0);
    // a leitura é sempre filtrada pela empresa informada pelo servidor
    expect(h.queries.every((x) => x.includes("client_id=emp-"))).toBe(true);
  });
  it("permissão: só quem tem 'configuracoes' (ou '*') vê; sem a permissão nem faz a consulta", async () => {
    expect(key(await getAlerts(A, "emp", ["agenda", "conversas"]))).not.toContain("whatsapp-qr");
    expect(h.queries.some((x) => x.startsWith("channels"))).toBe(false);
    expect(key(await getAlerts(A, "emp", ["*"]))).toContain("whatsapp-qr");
    expect(key(await getAlerts(A, "emp", ["configuracoes"]))).toContain("whatsapp-qr");
  });
  it("só canais do gateway e ativos: o WhatsApp oficial e o canal desativado não geram o aviso", async () => {
    h.tables.set("channels", [ch("a1", A, "desconectado", { kind: "whatsapp" }), ch("a2", A, "desconectado", { active: false }), ch("a3", A, "desconectado", { kind: "instagram" })]);
    expect(await countGatewayNotConnected(A)).toBe(0);
  });
  it("erro de leitura (ou exceção): sem aviso e sem derrubar a central de avisos", async () => {
    h.fail = true;
    expect(await countGatewayNotConnected(A)).toBe(0);
    expect(key(await getAlerts(A, "emp", ["configuracoes"]))).not.toContain("whatsapp-qr");
    h.fail = false; h.throws = true;
    expect(await countGatewayNotConnected(A)).toBe(0);
    await expect(getAlerts(A, "emp", ["configuracoes"])).resolves.toBeDefined();
  });
});
