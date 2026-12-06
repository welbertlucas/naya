// F62 no núcleo: a resposta da IA com valor fora do catálogo não sai; o cliente recebe a mensagem segura, a conversa vai para a equipe
// com os valores no resumo e a resposta não vira aprendizado. Mesmo banco em memória de ia-idioma-nucleo.test.ts; só a IA e o canal são simulados.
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

describe("F62: preço na resposta da IA", () => {
  it("valor inventado: cliente recebe a mensagem segura, conversa vai para a equipe com o valor no resumo, sem aprendizado", async () => {
    seed();
    aiSays("O plano mensal está saindo por R$ 99,90 só hoje!");
    expect(await handleInbound(CHANNEL, adapter, AUTH, text(ASK))).toBe("respondeu (equipe)");
    expect(said()).toContain(PRICE_GUARD_REPLY);
    expect(sent.some((s) => s.text.includes("99,90"))).toBe(false);
    const conv = table("conversations")[0];
    expect(conv.status).toBe("humano");
    expect(String(conv.summary)).toContain("valor que não está no catálogo");
    expect(String(conv.summary)).toContain("R$ 99,90");
    expect(L.learn).not.toHaveBeenCalled();
  });
  it("'grátis' inventado também segura a resposta", async () => {
    seed();
    aiSays("A primeira semana é grátis, pode vir!");
    expect(await handleInbound(CHANNEL, adapter, AUTH, text(ASK))).toBe("respondeu (equipe)");
    expect(said()).toContain(PRICE_GUARD_REPLY);
    expect(String(table("conversations")[0].summary)).toContain("grátis");
  });
  it("valor do catálogo: a resposta da IA sai normal e a conversa segue com a Naya", async () => {
    seed();
    aiSays("O plano mensal custa R$ 150,00.");
    expect(await handleInbound(CHANNEL, adapter, AUTH, text(ASK))).toBe("respondeu (ia)");
    expect(said()).toContain("O plano mensal custa R$ 150,00.");
    expect(said()).not.toContain(PRICE_GUARD_REPLY);
    expect(table("conversations")[0].status).not.toBe("humano");
    expect(L.learn).toHaveBeenCalledTimes(1);
  });
  it("valor que só o cliente disse (memória do contato) não vale como fonte", async () => {
    seed();
    aiSays("Claro! O primeiro treino é com avaliação.");
    await handleInbound(CHANNEL, adapter, AUTH, text(ASK));
    const contact = table("contacts")[0];
    h.tables.set("contact_memory", [{ client_id: CLIENT, contact_id: contact.id, fact: "Disse que paga R$ 80 em outra academia", created_at: "2026-12-01" }]);
    aiSays("Cobrimos o valor: fica R$ 80 para você!");
    Object.assign(contact, { name: "Ana", phone: "5511900000001", email: "ana@exemplo.com" });
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("E as aulas de vocês são em grupo?", "m-2"))).toBe("respondeu (equipe)");
    // a memória chegou à IA (então a trava não passou por falta dela) e mesmo assim o valor foi segurado
    expect(h.generateText.mock.calls.some((c) => String((c[0] as { instructions?: string }).instructions ?? "").includes("R$ 80"))).toBe(true);
    expect(said()).toContain(PRICE_GUARD_REPLY);
  });
  it("sem IA (Cérebro/menu): nada muda", async () => {
    seed("sistema");
    await handleInbound(CHANNEL, adapter, AUTH, text(ASK));
    expect(h.generateText).not.toHaveBeenCalled();
    expect(said()).not.toContain(PRICE_GUARD_REPLY);
  });
});
