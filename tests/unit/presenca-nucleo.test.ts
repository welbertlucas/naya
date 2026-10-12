// Presença ("digitando" / "gravando áudio") no núcleo de verdade (handleInbound), com banco em memória: só liga quando o canal está configurado e a Naya
// vai mesmo responder; nunca com atendimento humano; sempre encerrada ao fim (resposta enviada, resposta que não saiu ou erro).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Row[]>(), generateText: vi.fn(), seq: 0, failEmbed: false, failOutInsert: false }));

// Banco em memória com o mesmo jeito de consultar do cliente do Supabase (só o que o núcleo usa).
function builder(table: string) {
  const rows = () => (h.tables.get(table) ?? h.tables.set(table, []).get(table)!);
  const st = { op: "select" as "select" | "insert" | "update" | "delete", payload: null as Row | Row[] | null, filters: [] as ((r: Row) => boolean)[], order: [] as [string, boolean][], limit: Infinity, head: false, count: false };
  const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
  const run = () => {
    if (st.op === "insert") {
      if (table === "messages" && h.failOutInsert && (st.payload as Row).direction === "out") throw new Error("banco fora do ar");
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
vi.mock("@/lib/brain-search", async (orig) => ({
  ...(await orig<typeof import("@/lib/brain-search")>()),
  embedPendingChunks: async () => { if (h.failEmbed) throw new Error("falha depois da resposta"); },
}));

import { handleInbound } from "@/lib/core";
import type { ChannelAdapter, Inbound, PresenceMode } from "@/lib/channels/adapter";

const CLIENT = "cli-1";
const AUTH = { token: "t", account: "sim-1" };
const channel = (settings?: unknown) => ({ id: "ch-1", client_id: CLIENT, kind: "simulado", external_id: "sim-1", ...(settings === undefined ? {} : { settings }) });
const table = (n: string) => h.tables.get(n) ?? [];
const sent: { text: string }[] = [];
const starts: { mode: PresenceMode; messageId: string; chatId: string }[] = [];
const stops: string[] = [];
let sendOk = true;

const adapter: ChannelAdapter = {
  kind: "simulado", capabilities: { maxText: 4000, buttons: false, audio: true },
  parse: () => null,
  typing: async () => undefined,
  send: async (_a, _c, m) => { if (!sendOk) return { ok: false, error: "canal recusou" }; sent.push({ text: m.text }); return { ok: true, externalId: `out-${sent.length}` }; },
  presence: {
    modes: ["composing", "recording"],
    start: async (_a, chatId, mode, o) => { starts.push({ mode, messageId: o.messageId, chatId }); return true; },
    stop: async (_a, chatId) => { stops.push(chatId); },
  },
};
const text = (t: string, id = "m-1"): Inbound => ({ externalId: id, from: { id: "5511900000001", name: null }, chatId: "5511900000001", kind: "texto", text: t });
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
  h.tables.clear(); h.seq = 0; h.failEmbed = false; h.failOutInsert = false; sent.length = 0; starts.length = 0; stops.length = 0; sendOk = true;
  h.generateText.mockReset();
  vi.stubEnv("GOOGLE_EMBEDDING_KEY", ""); vi.stubEnv("AZURE_TRANSLATOR_KEY", ""); vi.stubEnv("AZURE_SPEECH_KEY", ""); vi.stubEnv("AZURE_SPEECH_REGION", "");
  h.tables.set("clients", [{ id: CLIENT, slug: "studio", name: "Studio Exemplo" }]);
  h.tables.set("ai_settings", [{ client_id: CLIENT, chat_provider: "sistema", fallback: [], provider_models: {}, reply_mode: "cerebro_primeiro", menu_enabled: true, menu_options: null, menu_greeting: null, languages: ["pt"], voice_reply: true }]);
  h.tables.set("brain_items", [{ id: "b1", client_id: CLIENT, layer: "operations", key: "horarios", question: "Horário", answer: "Seg a sáb, 9h às 18h", approved: true }]);
});

describe("presença: ativação", () => {
  it("canal com presence='typing': mostra 'digitando' para a mensagem recebida e a resposta sai normalmente", async () => {
    await handleInbound(channel({ presence: "typing" }), adapter, AUTH, text("Qual o horário?", "wamid.9"));
    await settle();
    expect(starts).toEqual([{ mode: "composing", messageId: "wamid.9", chatId: "5511900000001" }]);
    expect(sent.length).toBeGreaterThan(0);
    expect(stops).toHaveLength(0); // a resposta saiu: o próprio WhatsApp apaga o indicador, sem chamada extra
  });

  it("pedido de resposta em áudio com voz liberada e síntese configurada: mostra 'gravando'", async () => {
    vi.stubEnv("AZURE_SPEECH_KEY", "chave-de-mentira"); vi.stubEnv("AZURE_SPEECH_REGION", "brazilsouth");
    await handleInbound(channel({ presence: "typing" }), adapter, AUTH, text("Me responde em áudio: qual o horário?"));
    await settle();
    expect(starts.map((s) => s.mode)).toEqual(["recording"]);
  });

  it("pedido de áudio com voz liberada, mas síntese NÃO configurada no servidor: 'digitando' (a resposta será texto)", async () => {
    // beforeEach já zera AZURE_SPEECH_KEY
    await handleInbound(channel({ presence: "typing" }), adapter, AUTH, text("Me responde em áudio: qual o horário?"));
    await settle();
    expect(starts.map((s) => s.mode)).toEqual(["composing"]);
  });

  it("pedido de áudio sem voz liberada na empresa: continua 'digitando' (a resposta será texto)", async () => {
    vi.stubEnv("AZURE_SPEECH_KEY", "chave-de-mentira"); vi.stubEnv("AZURE_SPEECH_REGION", "brazilsouth");
    h.tables.get("ai_settings")![0].voice_reply = false;
    await handleInbound(channel({ presence: "typing" }), adapter, AUTH, text("Me responde em áudio: qual o horário?"));
    await settle();
    expect(starts.map((s) => s.mode)).toEqual(["composing"]);
  });
});

describe("presença: desativada mantém o comportamento atual", () => {
  it.each([["sem a opção", undefined], ["vazio", {}], ["off", { presence: "off" }], ["outro valor", { presence: "recording" }]])("%s: nenhuma chamada de presença e a resposta sai igual", async (_n, settings) => {
    await handleInbound(channel(settings), adapter, AUTH, text("Qual o horário?"));
    await settle();
    expect(starts).toHaveLength(0);
    expect(stops).toHaveLength(0);
    expect(sent.length).toBeGreaterThan(0);
  });
});

describe("presença: quando NÃO deve aparecer", () => {
  it("conversa em atendimento humano: sem indicador e sem resposta", async () => {
    h.tables.set("contacts", [{ id: "ct-1", client_id: CLIENT, name: "Ana" }]);
    h.tables.set("contact_identities", [{ id: "ci-1", client_id: CLIENT, contact_id: "ct-1", channel_kind: "simulado", external_id: "5511900000001" }]);
    h.tables.set("conversations", [{ id: "cv-1", client_id: CLIENT, contact_id: "ct-1", channel_id: "ch-1", status: "humano", last_message_at: "2026-01-01T00:00:00Z" }]);
    expect(await handleInbound(channel({ presence: "typing" }), adapter, AUTH, text("Oi, tudo bem?"))).toBe("com a equipe");
    await settle();
    expect(starts).toHaveLength(0);
    expect(stops).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("mensagem que não é texto nem áudio (a Naya só pede texto): sem indicador", async () => {
    await handleInbound(channel({ presence: "typing" }), adapter, AUTH, { ...text("", "m-img"), kind: "imagem" });
    await settle();
    expect(starts).toHaveLength(0);
  });

  it("descadastro: responde a confirmação e não mostra 'digitando'", async () => {
    await handleInbound(channel({ presence: "typing" }), adapter, AUTH, text("sair"));
    await settle();
    expect(starts).toHaveLength(0);
  });
});

describe("presença: encerramento", () => {
  it("resposta que o canal recusou (não saiu): o indicador é apagado", async () => {
    sendOk = false;
    await handleInbound(channel({ presence: "typing" }), adapter, AUTH, text("Qual o horário?"));
    await settle();
    expect(starts).toHaveLength(1);
    expect(stops).toEqual(["5511900000001"]);
  });

  it("erro no meio do processamento: o indicador é apagado e o erro continua subindo (a conversa vai para a equipe como antes)", async () => {
    h.failOutInsert = true;
    await expect(handleInbound(channel({ presence: "typing" }), adapter, AUTH, text("Qual o horário?"))).rejects.toThrow("banco fora do ar");
    await settle();
    expect(starts).toHaveLength(1);
    expect(stops).toEqual(["5511900000001"]);
    expect(table("conversations")[0].status).toBe("humano");
  });

  it("falha do próprio indicador não derruba nem atrasa a resposta", async () => {
    const quebrado: ChannelAdapter = { ...adapter, presence: { modes: ["composing"], start: async () => { throw new Error("canal fora do ar"); }, stop: async () => { throw new Error("fora"); } } };
    await expect(handleInbound(channel({ presence: "typing" }), quebrado, AUTH, text("Qual o horário?"))).resolves.toBeTypeOf("string");
    await settle();
    expect(sent.length).toBeGreaterThan(0);
  });
});
