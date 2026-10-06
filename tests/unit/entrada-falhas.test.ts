// F10: nunca perder mensagem do cliente. Roda o núcleo de verdade (handleInbound) com banco em memória:
//  - áudio que não pôde ser baixado ou transcrito vai para a equipe (humano + handoff_at + resumo claro);
//  - falha interna depois de a mensagem estar gravada coloca a conversa na equipe, sem perder a mensagem e sem reprocessar;
//  - falha depois de o cliente já ter recebido resposta NÃO tira a conversa da IA.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Row[]>(), generateText: vi.fn(), seq: 0, failEmbed: false }));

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
vi.mock("@/lib/brain-search", async (orig) => ({
  ...(await orig<typeof import("@/lib/brain-search")>()),
  embedPendingChunks: async () => { if (h.failEmbed) throw new Error("falha depois da resposta"); },
}));

import { handleInbound } from "@/lib/core";
import { audioHandoff, INBOUND_FAILED_SUMMARY } from "@/lib/core-rules";
import type { ChannelAdapter, Inbound } from "@/lib/channels/adapter";

const CLIENT = "cli-1";
const CHANNEL = { id: "ch-1", client_id: CLIENT, kind: "simulado", external_id: "sim-1" };
const AUTH = { token: "t", account: "sim-1" };
const table = (n: string) => h.tables.get(n) ?? [];
const sent: { text: string }[] = [];
let typingFails = false;
let download: ChannelAdapter["download"];

const adapter: ChannelAdapter = {
  kind: "simulado", capabilities: { maxText: 4000, buttons: false, audio: false },
  parse: () => null,
  typing: async () => { if (typingFails) throw new Error("canal fora do ar"); },
  send: async (_a, _c, m) => { sent.push({ text: m.text }); return { ok: true, externalId: `out-${sent.length}` }; },
  download: (...args) => download!(...args),
};
const text = (t: string, id = "m-1"): Inbound => ({ externalId: id, from: { id: "5511900000001", name: null }, chatId: "5511900000001", kind: "texto", text: t });
const voice = (id = "a-1"): Inbound => ({ ...text("", id), kind: "audio", media: { fileId: "file-1", mime: "audio/ogg", seconds: 7 } });

beforeEach(() => {
  h.tables.clear(); h.seq = 0; h.failEmbed = false; sent.length = 0; typingFails = false;
  h.generateText.mockReset();
  download = async () => ({ data: new Uint8Array([1, 2, 3]), mime: "audio/ogg" });
  vi.stubEnv("GOOGLE_EMBEDDING_KEY", ""); vi.stubEnv("AZURE_TRANSLATOR_KEY", ""); vi.stubEnv("AZURE_SPEECH_KEY", "");
  h.tables.set("clients", [{ id: CLIENT, slug: "studio", name: "Studio Exemplo" }]);
  // IA de chat em "sistema" (sem provedor) e sem voz: o áudio não tem como ser transcrito.
  h.tables.set("ai_settings", [{ client_id: CLIENT, chat_provider: "sistema", fallback: [], provider_models: {}, reply_mode: "cerebro_primeiro", menu_enabled: true, menu_options: null, menu_greeting: null, languages: ["pt"] }]);
  h.tables.set("brain_items", [{ id: "b1", client_id: CLIENT, layer: "operations", key: "horarios", question: "Horário", answer: "Seg a sáb, 9h às 18h", approved: true }]);
});

const conversation = () => table("conversations")[0];

describe("F10: áudio que a Naya não processa vai para a equipe", () => {
  it("áudio baixado e guardado, mas sem transcrição: responde ao cliente, passa para humano e explica o motivo", async () => {
    const result = await handleInbound(CHANNEL, adapter, AUTH, voice());
    expect(result).toBe("áudio sem transcrição");
    const expected = audioHandoff({ downloaded: true, stored: true });
    expect(sent.at(-1)!.text).toContain(expected.reply);
    expect(conversation()).toMatchObject({ status: "humano", summary: expected.summary });
    expect(typeof conversation().handoff_at).toBe("string");
    expect(String(conversation().summary)).toMatch(/Áudio não processado/);
    // O áudio do cliente continua na conversa para a equipe ouvir.
    expect(table("messages").find((m) => m.direction === "in")).toMatchObject({ kind: "audio", media_path: expect.stringContaining(`${CLIENT}/`) });
    expect(table("messages").filter((m) => m.direction === "out")).toHaveLength(1);
  });

  it("download que devolve nada: também vai para humano, dizendo que o áudio não pôde ser baixado", async () => {
    download = async () => null;
    const result = await handleInbound(CHANNEL, adapter, AUTH, voice());
    expect(result).toBe("áudio não baixado");
    const expected = audioHandoff({ downloaded: false, stored: false });
    expect(sent.at(-1)!.text).toContain(expected.reply);
    expect(conversation()).toMatchObject({ status: "humano", summary: expected.summary });
    expect(typeof conversation().handoff_at).toBe("string");
    expect(String(conversation().summary)).toMatch(/Áudio não processado.*baixar/);
  });

  it("download que lança erro (rede): não derruba nem perde a mensagem; vai para humano igual", async () => {
    download = async () => { throw new Error("ETIMEDOUT"); };
    await expect(handleInbound(CHANNEL, adapter, AUTH, voice())).resolves.toBe("áudio não baixado");
    expect(conversation().status).toBe("humano");
    expect(table("messages").filter((m) => m.direction === "in")).toHaveLength(1);
  });

  it("a resposta ao cliente é coerente com o repasse (promete a equipe, não pede só para escrever)", () => {
    for (const f of [{ downloaded: true, stored: true }, { downloaded: false, stored: false }, { downloaded: true, stored: false }]) {
      const h2 = audioHandoff(f);
      expect(h2.reply).toMatch(/avisei a equipe/);
      expect(h2.summary).toMatch(/^⚠️ Áudio não processado/);
    }
  });
});

describe("F10: falha depois de a mensagem estar gravada", () => {
  it("exceção antes de responder: a conversa vai para humano com aviso, a mensagem continua gravada, o erro sobe e nada é reprocessado", async () => {
    typingFails = true;
    await expect(handleInbound(CHANNEL, adapter, AUTH, text("Qual o horário?"))).rejects.toThrow("canal fora do ar");
    expect(conversation()).toMatchObject({ status: "humano", summary: INBOUND_FAILED_SUMMARY });
    expect(typeof conversation().handoff_at).toBe("string");
    const incoming = table("messages").filter((m) => m.direction === "in");
    expect(incoming).toHaveLength(1);
    expect(incoming[0].body).toBe("Qual o horário?");
    expect(sent).toHaveLength(0);
  });

  it("exceção DEPOIS de o cliente já ter recebido a resposta: a conversa segue com a IA (não vira humano à toa)", async () => {
    h.failEmbed = true;
    await expect(handleInbound(CHANNEL, adapter, AUTH, text("Qual o horário?"))).rejects.toThrow("falha depois da resposta");
    expect(sent.length).toBeGreaterThan(0);
    expect(conversation().status).toBe("ia");
    expect(conversation().summary ?? null).toBeNull();
  });
});
