// F10: mensagem recebida que não chegou a ser gravada vai para a fila e é reprocessada. Banco, núcleo e canais simulados.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Record<string, unknown>[]>(), handle: vi.fn(), auth: vi.fn() }));
const rows = (t: string) => (h.tables.get(t) ?? h.tables.set(t, []).get(t)!);
function builder(table: string) {
  const st = { op: "select", payload: null as Row | null, filters: [] as ((r: Row) => boolean)[], limit: 999, opts: null as { ignoreDuplicates?: boolean; onConflict?: string } | null };
  const run = (): Row[] => {
    if (st.op === "upsert") {
      const keys = (st.opts?.onConflict ?? "id").split(",");
      const dup = rows(table).find((r) => keys.every((k) => r[k] === st.payload![k]));
      if (dup) return [];
      const made = { id: `id-${rows(table).length + 1}`, status: "pendente", attempts: 0, created_at: "2026-10-13T00:00:00Z", ...st.payload! }; rows(table).push(made); return [made];
    }
    const hit = rows(table).filter((r) => st.filters.every((f) => f(r))).slice(0, st.limit);
    if (st.op === "update") hit.forEach((r) => Object.assign(r, st.payload));
    return hit;
  };
  const q: Record<string, unknown> = {
    select: () => q,
    upsert: (p: Row, o?: { ignoreDuplicates?: boolean; onConflict?: string }) => { st.op = "upsert"; st.payload = p; st.opts = o ?? null; return q; },
    update: (p: Row) => { st.op = "update"; st.payload = p; return q; },
    eq: (c: string, v: unknown) => { st.filters.push((r) => r[c] === v); return q; },
    lte: (c: string, v: string) => { st.filters.push((r) => String(r[c]) <= v); return q; },
    order: () => q, limit: (n: number) => { st.limit = n; return q; },
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(ok),
  };
  return q;
}
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder }) }));
vi.mock("@/lib/core", () => ({ handleInbound: h.handle, channelAuth: h.auth }));
vi.mock("@/lib/channels/registry", () => ({ ADAPTERS: { whatsapp_gateway: { kind: "whatsapp_gateway" } } }));

import type { Inbound } from "@/lib/channels/adapter";
import { INBOUND_MAX_AGE_HOURS, INBOUND_RETRY_MAX, isInbound, nextRetryAt, parkInbound, tooOld } from "@/lib/inbound-failures";
import { retryParkedInbound } from "@/lib/inbound-retry";

const NOW = new Date("2026-10-13T00:10:00Z");
const MSG: Inbound = { externalId: "evolution:A1", from: { id: "5511999990000", name: "Ana" }, chatId: "5511999990000", kind: "texto", text: "Oi, quero agendar" };
const CH = { id: "ch-1", client_id: "cli-1" };
const failures = () => rows("inbound_failures");

beforeEach(() => {
  h.tables.clear(); h.handle.mockReset(); h.auth.mockReset();
  h.tables.set("channels", [{ id: "ch-1", client_id: "cli-1", kind: "whatsapp_gateway", external_id: "inst", active: true, settings: {} }]);
  h.auth.mockResolvedValue({ token: "t", account: null });
});

describe("F10: regras da fila", () => {
  it("espera crescente (1, 5, 15, 30, 60 min) e no máximo 5 tentativas / 6 h", () => {
    expect([1, 2, 3, 4, 5].map((n) => (nextRetryAt(n, NOW).getTime() - NOW.getTime()) / 60000)).toEqual([1, 5, 15, 30, 60]);
    expect(INBOUND_RETRY_MAX).toBe(5);
    expect(tooOld(new Date(NOW.getTime() - (INBOUND_MAX_AGE_HOURS * 60 - 1) * 60000).toISOString(), NOW)).toBe(false);
    expect(tooOld(new Date(NOW.getTime() - (INBOUND_MAX_AGE_HOURS * 60 + 1) * 60000).toISOString(), NOW)).toBe(true);
  });
  it("payload só vale com os campos da mensagem", () => {
    expect(isInbound(MSG)).toBe(true);
    for (const v of [null, {}, { ...MSG, kind: "video" }, { ...MSG, from: null }, { ...MSG, externalId: 5 }]) expect(isInbound(v)).toBe(false);
  });
});

describe("F10: guardar a mensagem não gravada", () => {
  it("guarda uma vez por canal + id externo (repetir a falha não duplica)", async () => {
    await parkInbound(CH, MSG, new Error("falha no banco"));
    await parkInbound(CH, MSG, new Error("de novo"));
    expect(failures()).toHaveLength(1);
    expect(failures()[0]).toMatchObject({ client_id: "cli-1", channel_id: "ch-1", external_id: "evolution:A1", status: "pendente", payload: MSG });
  });
});

describe("F10: reprocesso pelo worker", () => {
  const park = async () => { await parkInbound(CH, MSG, new Error("x")); Object.assign(failures()[0], { next_try_at: "2026-10-13T00:00:00Z" }); };
  it("reprocessa, resolve e limpa o texto do cliente guardado", async () => {
    await park();
    h.handle.mockResolvedValue("respondeu (ia)");
    expect(await retryParkedInbound(NOW)).toEqual({ retried: 1, resolved: 1, failed: 0, gaveUp: 0 });
    expect(h.handle).toHaveBeenCalledTimes(1);
    expect(h.handle.mock.calls[0][3]).toEqual(MSG);
    expect(failures()[0]).toMatchObject({ status: "resolvida", payload: {}, attempts: 1 });
  });
  it("mensagem que já tinha sido gravada ('repetida') também encerra a pendência", async () => {
    await park();
    h.handle.mockResolvedValue("repetida");
    expect((await retryParkedInbound(NOW)).resolved).toBe(1);
  });
  it("falha de novo: continua pendente, com espera maior e o motivo registrado", async () => {
    await park();
    h.handle.mockRejectedValue(new Error("banco fora do ar"));
    expect(await retryParkedInbound(NOW)).toMatchObject({ retried: 1, failed: 1, resolved: 0 });
    expect(failures()[0]).toMatchObject({ status: "pendente", attempts: 1, error: "banco fora do ar" });
    expect(Date.parse(failures()[0].next_try_at as string)).toBe(NOW.getTime() + 60000);
    expect(await retryParkedInbound(NOW)).toMatchObject({ retried: 0 }); // ainda não venceu a espera
  });
  it("'erro ao gravar' devolvido pelo núcleo conta como falha", async () => {
    await park();
    h.handle.mockResolvedValue("erro ao gravar: x");
    expect(await retryParkedInbound(NOW)).toMatchObject({ failed: 1, resolved: 0 });
  });
  it("desiste depois de 5 tentativas, de 6 h ou com canal indisponível sem credencial (esta última só espera)", async () => {
    await park(); Object.assign(failures()[0], { attempts: 5 });
    expect((await retryParkedInbound(NOW)).gaveUp).toBe(1);
    expect(failures()[0].status).toBe("desistiu");
    h.tables.set("inbound_failures", []);
    await park(); Object.assign(failures()[0], { created_at: "2026-10-12T10:00:00Z" });
    expect((await retryParkedInbound(NOW)).gaveUp).toBe(1);
    h.tables.set("inbound_failures", []);
    await park(); h.auth.mockResolvedValue(null);
    expect(await retryParkedInbound(NOW)).toMatchObject({ failed: 1, gaveUp: 0 });
    expect(failures()[0].status).toBe("pendente");
  });
  it("sem nada a reprocessar não chama o núcleo", async () => {
    expect(await retryParkedInbound(NOW)).toEqual({ retried: 0, resolved: 0, failed: 0, gaveUp: 0 });
    expect(h.handle).not.toHaveBeenCalled();
  });
});
