// Voz da resposta da IA: a voz usa o mesmo idioma confiável que a ordem dada à IA (replyLang); sem idioma confiável, o fallback de antes (detectLanguage).
// Roda o núcleo de verdade (handleInbound → decideReply → chat() → synthesize) com banco em memória; só a IA, o Azure Speech, o tradutor e o canal são simulados.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Row[]>(), generateText: vi.fn(), recognize: vi.fn(), synthesize: vi.fn(), translator: false, tr: vi.fn(), seq: 0 }));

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

vi.mock("@/lib/speech", async (orig) => ({ ...(await orig<typeof import("@/lib/speech")>()), recognize: h.recognize, synthesize: h.synthesize }));
vi.mock("@/lib/translate", async (orig) => ({ ...(await orig<typeof import("@/lib/translate")>()), translatorConfigured: () => h.translator, translatorFor: () => h.tr }));

import { handleInbound } from "@/lib/core";
import type { ChannelAdapter, Inbound } from "@/lib/channels/adapter";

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

function seed(chatProvider: string) {
  h.tables.clear(); h.seq = 0; sent.length = 0;
  h.tables.set("clients", [{ id: CLIENT, slug: "studio", name: "Studio Exemplo" }]);
  h.tables.set("ai_settings", [{ client_id: CLIENT, chat_provider: chatProvider, fallback: [], provider_models: {}, reply_mode: "cerebro_primeiro", menu_enabled: true, menu_options: null, menu_greeting: null, languages: ["pt", "en", "es", "outros"], voice_reply: true, voice_gender: "feminina" }]);
  h.tables.set("secrets", [{ client_id: CLIENT, owner_kind: "ai", owner_id: null, name: "openai", value_enc: "v1.x.y.z" }]);
  h.tables.set("brain_items", [{ id: "b1", client_id: CLIENT, layer: "operations", key: "horarios", question: "Horário", answer: "Seg a sáb, 9h às 18h", approved: true }]);
}

beforeEach(() => {
  h.generateText.mockReset(); h.recognize.mockReset(); h.synthesize.mockReset(); h.tr.mockReset(); h.translator = false;
  h.synthesize.mockResolvedValue(new Uint8Array([1, 2, 3]));
  h.generateText.mockResolvedValue({ text: "ok", totalUsage: { inputTokens: 1, outputTokens: 1 } });
  vi.stubEnv("GOOGLE_EMBEDDING_KEY", ""); vi.stubEnv("AZURE_TRANSLATOR_KEY", ""); vi.stubEnv("AZURE_SPEECH_KEY", "");
});

const ASK = "Me responda em áudio.";
const voiceLang = () => (h.synthesize.mock.calls[0][0] as { lang: string | null }).lang;

describe("voz da resposta da IA", () => {
  it("português (palavras típicas): voz em pt", async () => {
    seed("openai");
    await handleInbound(CHANNEL, adapter, AUTH, text(`Quero saber o valor da mensalidade. ${ASK}`));
    expect(h.synthesize).toHaveBeenCalledTimes(1);
    expect(voiceLang()).toBe("pt");
  });
  it("inglês: voz em en", async () => {
    seed("openai");
    await handleInbound(CHANNEL, adapter, AUTH, text(`Hello, how much is the monthly fee? ${ASK}`));
    expect(voiceLang()).toBe("en");
  });
  it("espanhol: voz em es", async () => {
    seed("openai");
    await handleInbound(CHANNEL, adapter, AUTH, text(`Hola, cuanto cuesta la mensualidad? ${ASK}`));
    expect(voiceLang()).toBe("es");
  });
  it("francês com tradutor (langCode 'fr' confiável): voz em fr, a mesma da ordem dada à IA", async () => {
    seed("openai"); h.translator = true;
    h.tr.mockResolvedValue({ texts: ["Onde fica o estúdio de yoga?"], detected: "fr" });
    await handleInbound(CHANNEL, adapter, AUTH, text(`Bonjour, je voudrais savoir où se trouve votre studio ici. ${ASK}`));
    expect(h.generateText).toHaveBeenCalledTimes(1);
    expect((h.generateText.mock.calls[0][0] as { instructions: string }).instructions).toContain("Responda no mesmo idioma da última mensagem do cliente");
    expect(voiceLang()).toBe("fr");
  });
  it("francês sem tradutor (nenhum idioma confiável): preserva o fallback de antes, voz em pt (e a IA, sem ordem em português)", async () => {
    seed("openai");
    await handleInbound(CHANNEL, adapter, AUTH, text(`Bonjour, je voudrais savoir où se trouve votre studio ici. ${ASK}`));
    expect((h.generateText.mock.calls[0][0] as { instructions: string }).instructions).not.toMatch(/Responda sempre em português/);
    expect(voiceLang()).toBe("pt");
  });
  it("inglês com 'en' desligado nas configurações da empresa: o fallback de antes segue valendo (voz em en pela detecção)", async () => {
    seed("openai");
    (h.tables.get("ai_settings")![0] as Row).languages = ["pt"];
    await handleInbound(CHANNEL, adapter, AUTH, text(`Hello, how much is the monthly fee? ${ASK}`));
    expect(voiceLang()).toBe("en");
  });
  it("sem pedido de áudio: nenhuma voz é gerada", async () => {
    seed("openai");
    await handleInbound(CHANNEL, adapter, AUTH, text(FR_PLAIN));
    expect(h.synthesize).not.toHaveBeenCalled();
  });
});
const FR_PLAIN = "Bonjour, je voudrais savoir où se trouve votre studio ici.";
