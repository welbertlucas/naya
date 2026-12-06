// A IA disse "vou confirmar com a equipe" (não sabia) ou "vou avisar a equipe": a conversa vai para a equipe. Antes ninguém era avisado
// e a promessa virava sugestão em "Ensine a Naya" (teste pelo celular, 06/12/2026). Mesmo banco em memória de ia-idioma-nucleo.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Row[]>(), generateText: vi.fn(), recognize: vi.fn(), seq: 0 }));
const L = vi.hoisted(() => ({ learn: vi.fn(async () => "ignorar") }));

// Banco em memória com o mesmo jeito de consultar do cliente do Supabase (só o que o núcleo usa).
function builder(table: string) {
  const rows = () => (h.tables.get(table) ?? h.tables.set(table, []).get(table)!);
  const st = { op: "select" as "select" | "insert" | "update" | "delete", payload: null as Row | Row[] | null, filters: [] as ((r: Row) => boolean)[], order: [] as [string, boolean][], limit: Infinity, head: false, count: false };
  const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
  const run = () => {
    if (st.op === "insert") {
      const made = (Array.isArray(st.payload) ? st.payload : [st.payload!]).map((p) => ({ id: `id-${++h.seq}`, created_at: new Date().toISOString(), ...p }));
      rows().push(...made);
      return made;
    }
    const hit = rows().filter((r) => st.filters.every((f) => f(r)));
    if (st.op === "update") { hit.forEach((r) => Object.assign(r, st.payload)); return hit; }
    if (st.op === "delete") { h.tables.set(table, rows().filter((r) => !hit.includes(r))); return hit; }
    for (const [c, asc] of [...st.order].reverse()) hit.sort((a, b) => (String(a[c] ?? "") < String(b[c] ?? "") ? -1 : String(a[c] ?? "") > String(b[c] ?? "") ? 1 : 0) * (asc ? 1 : -1));
    return hit.slice(0, st.limit);
  };
  const result = (many: boolean, orNull: boolean) => {
    const out = run();
    if (st.head) return { data: null, error: null, count: out.length };
    if (many) return { data: out, error: null, count: out.length };
    if (!out[0] && !orNull) return { data: null, error: { code: "PGRST116", message: "sem linha" } };
    return { data: out[0] ?? null, error: null };
  };
  const q: Record<string, unknown> = {
    select: (_c?: string, o?: { head?: boolean }) => { if (st.op === "select") st.head = !!o?.head; return q; },
    insert: (p: Row | Row[]) => { st.op = "insert"; st.payload = p; return q; },
    upsert: (p: Row | Row[]) => { st.op = "insert"; st.payload = p; return q; },
    update: (p: Row) => { st.op = "update"; st.payload = p; return q; },
    delete: () => { st.op = "delete"; return q; },
    eq: (c: string, v: unknown) => { st.filters.push((r) => same(r[c], v)); return q; },
    neq: (c: string, v: unknown) => { st.filters.push((r) => !same(r[c], v)); return q; },
    is: (c: string, v: unknown) => { st.filters.push((r) => same(r[c], v)); return q; },
    in: (c: string, v: unknown[]) => { st.filters.push((r) => v.includes(r[c])); return q; },
    gte: (c: string, v: string) => { st.filters.push((r) => String(r[c] ?? "") >= v); return q; },
    order: (c: string, o?: { ascending?: boolean }) => { st.order.push([c, o?.ascending !== false]); return q; },
    limit: (n: number) => { st.limit = n; return q; },
    single: async () => result(false, false),
    maybeSingle: async () => result(false, true),
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result(true, true)).then(ok, bad),
  };
  return new Proxy(q, { get: (t, k) => (k in t ? t[k as string] : () => { throw new Error(`banco simulado: ${table}.${String(k)}() não implementado`); }) });
}
const fakeDb = {
  from: (t: string) => builder(t),
  rpc: async (fn: string) => ({ data: fn === "ai_spend_today" ? { cost_micros: 0, budget_cents: 200 } : null, error: null }),
  storage: { from: () => ({ upload: async () => ({ error: null }) }) },
};

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb }));
vi.mock("@/lib/secrets", () => ({ decrypt: (s: string | null) => (s ? "chave-de-mentira" : null) }));
vi.mock("ai", async (orig) => ({ ...(await orig<typeof import("ai")>()), generateText: h.generateText }));
vi.mock("@/lib/learning", async (orig) => ({ ...(await orig<typeof import("@/lib/learning")>()), learnFromAi: L.learn }));

import { handleInbound } from "@/lib/core";
import type { ChannelAdapter, Inbound } from "@/lib/channels/adapter";
import { PRICE_GUARD_REPLY } from "@/lib/price-guard";

const CLIENT = "cli-1";
const CHANNEL = { id: "ch-1", client_id: CLIENT, kind: "simulado", external_id: "sim-1" };
const AUTH = { token: "t", account: "sim-1" };
const sent: { text: string }[] = [];
const adapter: ChannelAdapter = {
  kind: "simulado", capabilities: { maxText: 4000, buttons: false, audio: false },
  parse: () => null, typing: async () => undefined,
  send: async (_a, _c, m) => { sent.push({ text: m.text }); return { ok: true, externalId: `out-${sent.length}` }; },
  download: async () => ({ data: new Uint8Array([1, 2, 3]), mime: "audio/ogg" }),
};
const text = (t: string, id = "m-1"): Inbound => ({ externalId: id, from: { id: "5511900000001", name: null }, chatId: "5511900000001", kind: "texto", text: t });
const said = () => sent.map((s) => s.text).join("\n"); // a 1ª resposta vem junto com o aviso de privacidade
const table = (n: string) => h.tables.get(n) ?? [];
const ASK = "Me conta como funciona o primeiro treino aí"; // pergunta que a IA responde (a de preço direto sai do catálogo, camada "dados")

function seed(chatProvider = "openai") {
  h.tables.clear(); h.seq = 0; sent.length = 0;
  h.tables.set("clients", [{ id: CLIENT, slug: "studio", name: "Studio Exemplo" }]);
  h.tables.set("ai_settings", [{ client_id: CLIENT, chat_provider: chatProvider, fallback: [], provider_models: {}, reply_mode: "cerebro_primeiro", menu_enabled: true, menu_options: null, menu_greeting: null, languages: ["pt", "en", "es", "outros"] }]);
  h.tables.set("secrets", [{ client_id: CLIENT, owner_kind: "ai", owner_id: null, name: "openai", value_enc: "v1.x.y.z" }]);
  h.tables.set("offerings", [{ client_id: CLIENT, name: "Plano mensal", kind: "plano", description: null, duration_min: null, price: 150, promo_price: null, promo_until: null, active: true, sort: 1 }]);
}
// 1ª chamada = resposta ao cliente; as seguintes (resumo para a equipe, memória) recebem um texto neutro.
const aiSays = (reply: string) => h.generateText.mockResolvedValueOnce({ text: reply, totalUsage: { inputTokens: 1, outputTokens: 1 } });

beforeEach(() => {
  h.generateText.mockReset(); h.recognize.mockReset(); L.learn.mockClear();
  h.generateText.mockResolvedValue({ text: "Cliente quer saber o preço.", totalUsage: { inputTokens: 1, outputTokens: 1 } });
  vi.stubEnv("GOOGLE_EMBEDDING_KEY", ""); vi.stubEnv("AZURE_TRANSLATOR_KEY", ""); vi.stubEnv("AZURE_SPEECH_KEY", "");
});

describe("IA que não sabe ou promete a equipe", () => {
  it("'vou confirmar com eles' (variação real de 06/12): conversa vai para a equipe, pergunta vira 'sem resposta', não sugestão", async () => {
    seed();
    aiSays("Dúvidas sobre pedidos de pacote vão para a equipe. Vou confirmar com eles e te respondo em breve por aqui! 😊💜");
    expect(await handleInbound(CHANNEL, adapter, AUTH, text(ASK))).toBe("respondeu (ia)");
    expect(said()).toContain("Vou confirmar com eles");
    const conv = table("conversations")[0];
    expect(conv.status).toBe("humano");
    expect(String(conv.summary)).toContain("não achou a resposta");
    expect(L.learn).not.toHaveBeenCalled();
    expect(table("brain_pending").map((p) => p.kind)).toEqual(["sem_resposta"]);
  });
  it("frase fixa da instrução: mesmo resultado", async () => {
    seed();
    aiSays("Vou confirmar com a equipe e já te respondo por aqui.");
    await handleInbound(CHANNEL, adapter, AUTH, text(ASK));
    expect(table("conversations")[0].status).toBe("humano");
  });
  it("'vou avisar a equipe': vai para a equipe, sem virar 'sem resposta'", async () => {
    seed();
    aiSays("Por enquanto não agendo por aqui, mas vou avisar a equipe, que combina o horário com você!");
    await handleInbound(CHANNEL, adapter, AUTH, text(ASK));
    const conv = table("conversations")[0];
    expect(conv.status).toBe("humano");
    expect(String(conv.summary)).toContain("a equipe vai cuidar deste assunto");
    expect(table("brain_pending").filter((p) => p.kind === "sem_resposta")).toHaveLength(0);
  });
  it("resposta completa: fica com a Naya", async () => {
    seed();
    aiSays("O primeiro treino começa com uma avaliação e um tour pela academia.");
    await handleInbound(CHANNEL, adapter, AUTH, text(ASK));
    expect(table("conversations")[0].status).not.toBe("humano");
    expect(L.learn).toHaveBeenCalledTimes(1);
  });
  it("a instrução da IA traz a frase fixa", async () => {
    seed();
    aiSays("ok");
    await handleInbound(CHANNEL, adapter, AUTH, text(ASK));
    expect(String((h.generateText.mock.calls[0][0] as { instructions: string }).instructions)).toContain("Vou confirmar com a equipe e já te respondo por aqui.");
  });
});
