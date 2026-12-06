// Ritmo das respostas no WhatsApp por QR (decisão do dono de 06/12/2026) no núcleo de verdade (handleInbound), com banco em memória (mesmo simulador de
// presenca-nucleo.test.ts): juntar mensagens seguidas (6 s), atraso variável (3 a 8 s desde o início do preparo) e teto de 20 respostas por minuto no número.
// O número oficial, o Instagram e os outros canais não mudam.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  tables: new Map<string, Row[]>(), generateText: vi.fn(), seq: 0, failEmbed: false, failOutInsert: false,
  reserves: [] as Record<string, unknown>[], reserveReply: (() => ({ data: true, error: null })) as () => { data: unknown; error: unknown },
}));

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
    gt: (c: string, v: string) => { st.filters.push((r) => String(r[c] ?? "") > v); return q; },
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
  rpc: async (fn: string, args: Record<string, unknown>) => {
    if (fn === "reserve_reply_slot") { h.reserves.push(args); return h.reserveReply(); }
    return { data: fn === "ai_spend_today" ? { cost_micros: 0, budget_cents: 200 } : null, error: null };
  },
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
import { CAP_RETRY_MS, CAP_WAIT_MS, JOIN_WAIT_MS, pacingClock, REPLY_CAP_PER_MINUTE, remainingDelayMs, waitForReplySlot } from "@/lib/reply-pacing";
import type { ChannelAdapter, Inbound, PresenceMode } from "@/lib/channels/adapter";

const CLIENT = "cli-1";
const AUTH = { token: "t", account: "sim-1" };
const channel = (kind = "whatsapp_gateway") => ({ id: "ch-1", client_id: CLIENT, kind, external_id: "sim-1" });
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
const sleeps: number[] = [];
let onJoinWait: (() => void) | null = null;
let clockNow = 1_000_000;
beforeEach(() => {
  sleeps.length = 0; onJoinWait = null; clockNow = 1_000_000; h.reserves.length = 0; h.reserveReply = () => ({ data: true, error: null });
  pacingClock.sleep = async (ms: number) => { sleeps.push(ms); if (ms === JOIN_WAIT_MS) onJoinWait?.(); };
  pacingClock.random = () => 1; // alvo de 8 s
  pacingClock.now = () => clockNow;
  h.tables.clear(); h.seq = 0; h.failEmbed = false; h.failOutInsert = false; sent.length = 0; starts.length = 0; stops.length = 0; sendOk = true;
  h.generateText.mockReset();
  vi.stubEnv("GOOGLE_EMBEDDING_KEY", ""); vi.stubEnv("AZURE_TRANSLATOR_KEY", ""); vi.stubEnv("AZURE_SPEECH_KEY", ""); vi.stubEnv("AZURE_SPEECH_REGION", "");
  h.tables.set("clients", [{ id: CLIENT, slug: "studio", name: "Studio Exemplo" }]);
  h.tables.set("ai_settings", [{ client_id: CLIENT, chat_provider: "sistema", fallback: [], provider_models: {}, reply_mode: "cerebro_primeiro", menu_enabled: true, menu_options: null, menu_greeting: null, languages: ["pt"], voice_reply: true }]);
  h.tables.set("brain_items", [{ id: "b1", client_id: CLIENT, layer: "operations", key: "horarios", question: "Horário", answer: "Seg a sáb, 9h às 18h", approved: true }]);
});


const later = (s: number) => new Date(Date.now() + s * 1000).toISOString();

describe("ritmo no WhatsApp por QR", () => {
  it("espera para juntar, espera o atraso e reserva a vez no número antes de responder", async () => {
    const r = await handleInbound(channel(), adapter, AUTH, text("Qual o horário?"));
    await settle();
    expect(sent.length).toBeGreaterThan(0);
    expect(sleeps[0]).toBe(JOIN_WAIT_MS);
    expect(sleeps).toContain(8000); // relógio parado: o preparo "não levou tempo", então espera o alvo inteiro
    expect(h.reserves).toEqual([{ p_client: CLIENT, p_channel: "ch-1", p_limit: REPLY_CAP_PER_MINUTE }]);
    expect(r).not.toMatch(/juntada/);
  });

  it("a pessoa mandou outra mensagem durante a espera: esta não é respondida (a próxima responde lendo as duas)", async () => {
    onJoinWait = () => h.tables.get("messages")!.push({ id: "m-novo", conversation_id: h.tables.get("conversations")![0].id, direction: "in", created_at: later(3), body: "e aos sábados?" });
    const r = await handleInbound(channel(), adapter, AUTH, text("Qual o horário?"));
    expect(r).toBe("juntada com a próxima mensagem");
    expect(sent).toHaveLength(0);
    expect(h.reserves).toHaveLength(0);
  });

  it("a equipe assumiu a conversa durante a espera: a Naya não responde", async () => {
    onJoinWait = () => { h.tables.get("conversations")![0].status = "humano"; };
    const r = await handleInbound(channel(), adapter, AUTH, text("Qual o horário?"));
    expect(r).toBe("com a equipe");
    expect(sent).toHaveLength(0);
  });

  it("a IA já levou mais que o atraso: não espera mais nada", async () => {
    let calls = 0;
    pacingClock.now = () => (++calls > 2 ? clockNow + 20_000 : clockNow); // 1º: chegada; 2º: fim da espera de juntar; 3º: na hora de mandar, a IA já levou 20 s
    await handleInbound(channel(), adapter, AUTH, text("Qual o horário?"));
    expect(sleeps.filter((ms) => ms !== JOIN_WAIT_MS && ms !== CAP_RETRY_MS)).toEqual([]);
  });

  it("número no teto: espera a vez e responde quando abre", async () => {
    let n = 0;
    h.reserveReply = () => ({ data: ++n >= 3, error: null });
    await handleInbound(channel(), adapter, AUTH, text("Qual o horário?"));
    expect(sleeps.filter((ms) => ms === CAP_RETRY_MS)).toHaveLength(2);
    expect(sent.length).toBeGreaterThan(0);
  });

  it("número no teto o tempo todo: depois da espera máxima a resposta sai assim mesmo (nunca se perde)", async () => {
    h.reserveReply = () => ({ data: false, error: null });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await handleInbound(channel(), adapter, AUTH, text("Qual o horário?"));
    expect(sleeps.filter((ms) => ms === CAP_RETRY_MS).reduce((a, b) => a + b, 0)).toBe(CAP_WAIT_MS);
    expect(sent.length).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/teto por minuto/), "ch-1");
  });

  it("o banco não respondeu a reserva: responde sem esperar a vez", async () => {
    h.reserveReply = () => ({ data: null, error: { message: "fora do ar" } });
    await handleInbound(channel(), adapter, AUTH, text("Qual o horário?"));
    expect(sleeps.filter((ms) => ms === CAP_RETRY_MS)).toHaveLength(0);
    expect(sent.length).toBeGreaterThan(0);
  });
});

describe("outros canais não mudam", () => {
  it.each(["whatsapp", "instagram", "simulado"])("%s: sem juntar, sem atraso e sem teto", async (kind) => {
    await handleInbound(channel(kind), adapter, AUTH, text("Qual o horário?"));
    expect(sleeps).toEqual([]);
    expect(h.reserves).toEqual([]);
    expect(sent.length).toBeGreaterThan(0);
  });
});

describe("regras do ritmo", () => {
  it("atraso entre 3 e 8 s, descontado o tempo que já passou", () => {
    expect(remainingDelayMs(0, 0)).toBe(3000);
    expect(remainingDelayMs(1, 0)).toBe(8000);
    expect(remainingDelayMs(0.5, 2000)).toBe(3500);
    expect(remainingDelayMs(1, 9000)).toBe(0);
    expect(remainingDelayMs(5, -10)).toBe(8000); // valores fora da faixa não passam do teto
  });
  it("espera a vez em passos e desiste no tempo máximo", async () => {
    const waits: number[] = [];
    const clock = { sleep: async (ms: number) => { waits.push(ms); } };
    expect(await waitForReplySlot(async () => true, clock)).toBe("agora");
    expect(await waitForReplySlot(async () => null, clock)).toBe("agora");
    expect(await waitForReplySlot(async () => { throw new Error("x"); }, clock)).toBe("agora");
    waits.length = 0;
    expect(await waitForReplySlot(async () => false, clock)).toBe("sem_vez");
    expect(waits.reduce((a, b) => a + b, 0)).toBe(CAP_WAIT_MS);
  });
});
