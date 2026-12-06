// F44 6.5.4: "Vocês aceitam bitcoin?" quando o Cérebro não tem a resposta e a IA de chat está ligada.
// Roda o núcleo de verdade (handleInbound → decideReply → chat()) com banco em memória e só o provedor de IA simulado:
// sem rede, sem banco remoto, sem WhatsApp, sem chave real.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Row[]>(), generateText: vi.fn(), seq: 0 }));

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

import { handleInbound } from "@/lib/core";
import type { ChannelAdapter } from "@/lib/channels/adapter";

const CLIENT = "cli-1";
const CHANNEL = { id: "ch-1", client_id: CLIENT, kind: "simulado", external_id: "sim-1" };
const QUESTION = "Vocês aceitam bitcoin?";
const IDK = "Não tenho essa informação aqui, mas vou confirmar com a equipe e te respondo em breve.";

const sent: { text: string }[] = [];
const adapter: ChannelAdapter = {
  kind: "simulado", capabilities: { maxText: 4000, buttons: false, audio: false },
  parse: () => null, typing: async () => undefined,
  send: async (_a, _c, m) => { sent.push({ text: m.text }); return { ok: true, externalId: `out-${sent.length}` }; },
};
const inbound = (text: string, id = "m-1") => ({ externalId: id, from: { id: "5511900000001", name: null }, chatId: "5511900000001", kind: "texto" as const, text });
const table = (n: string) => h.tables.get(n) ?? [];

function seed(chatProvider: string) {
  h.tables.clear(); h.seq = 0; sent.length = 0;
  h.tables.set("clients", [{ id: CLIENT, slug: "studio", name: "Studio Exemplo" }]);
  h.tables.set("ai_settings", [{ client_id: CLIENT, chat_provider: chatProvider, fallback: [], provider_models: {}, reply_mode: "cerebro_primeiro", menu_enabled: true, menu_options: null, menu_greeting: null, languages: ["pt"] }]);
  h.tables.set("secrets", [{ client_id: CLIENT, owner_kind: "ai", owner_id: null, name: "openai", value_enc: "v1.x.y.z" }]);
  // Cérebro: só horários. Nada sobre bitcoin.
  h.tables.set("brain_items", [{ id: "b1", client_id: CLIENT, layer: "operations", key: "horarios", question: "Horário", answer: "Seg a sáb, 9h às 18h", approved: true }]);
}

beforeEach(() => {
  h.generateText.mockReset();
  vi.stubEnv("GOOGLE_EMBEDDING_KEY", "");
  vi.stubEnv("AZURE_TRANSLATOR_KEY", "");
  vi.stubEnv("AZURE_SPEECH_KEY", "");
});

describe("F44 6.5.4: pergunta que o Cérebro não responde, com a IA de chat ligada", () => {
  it("o núcleo chama a IA, entrega a resposta, registra a pendência 'sem_resposta' e passa a conversa para a equipe (a IA disse que vai confirmar com a equipe)", async () => {
    seed("openai");
    h.generateText.mockResolvedValue({ text: IDK, totalUsage: { inputTokens: 10, outputTokens: 5 } });
    const result = await handleInbound(CHANNEL, adapter, { token: "t", account: "sim-1" }, inbound(QUESTION));

    expect(result).toBe("respondeu (ia)");
    expect(h.generateText).toHaveBeenCalledTimes(2); // a resposta e o resumo para a equipe (F76)
    const call = h.generateText.mock.calls[0][0] as { messages: { role: string; content: string }[] };
    expect(call.messages.at(-1)).toEqual({ role: "user", content: QUESTION });

    // A resposta chegou ao canal e foi gravada; não é o menu.
    expect(sent.at(-1)!.text).toContain(IDK);
    expect(sent.at(-1)!.text).not.toContain("É só responder com o número");
    const out = table("messages").filter((m) => m.direction === "out");
    expect(out).toHaveLength(1);
    expect(String(out[0].body)).toContain(IDK);
    expect((out[0].payload as { layer: string }).layer).toBe("ia");

    // Regra existente (learning-rules): IA que "confirma com a equipe" = não sabia → pendência sem_resposta, sem resposta sugerida.
    const pending = table("brain_pending");
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ client_id: CLIENT, kind: "sem_resposta", question: QUESTION });
    expect(pending[0].suggested_answer ?? null).toBeNull(); // sem resposta sugerida (no banco real a coluna fica nula)
    // F76 (06/12/2026): a IA prometeu que a equipe confirma, então a conversa vai para a equipe; o uso foi registrado (resposta + resumo).
    expect(table("conversations")[0].status).toBe("humano");
    expect(table("ai_usage")).toContainEqual(expect.objectContaining({ client_id: CLIENT, task: "chat", provider: "openai", ok: true }));
  });

  it("nada da chave nem do texto cifrado aparece na resposta ou no que foi gravado", async () => {
    seed("openai");
    h.generateText.mockResolvedValue({ text: IDK, totalUsage: { inputTokens: 1, outputTokens: 1 } });
    await handleInbound(CHANNEL, adapter, { token: "t", account: "sim-1" }, inbound(QUESTION));
    const dump = JSON.stringify([sent, table("messages"), table("brain_pending"), table("ai_usage")]);
    expect(dump).not.toContain("chave-de-mentira");
    expect(dump).not.toContain("v1.x.y.z");
  });

  it("contraste: com a IA de chat em 'sistema' (o que aconteceu no ensaio) a IA não é chamada e sai o menu", async () => {
    seed("sistema");
    const result = await handleInbound(CHANNEL, adapter, { token: "t", account: "sim-1" }, inbound(QUESTION));
    expect(result).toBe("respondeu (menu)");
    expect(h.generateText).not.toHaveBeenCalled();
    expect(sent.at(-1)!.text).toContain("Posso ajudar com uma destas opções:");
    expect(table("brain_pending")).toHaveLength(0);
  });
});
