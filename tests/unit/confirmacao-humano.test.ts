// Confirmação de agendamento pela conversa (core.ts), rodando o núcleo de verdade (handleInbound) com banco em memória:
//  - com atendente humano, o "confirmo" curto à pergunta do agendador confirma o agendamento SEM mensagem, SEM IA e sem mudar o status humano;
//  - qualquer outra coisa (frase longa, pergunta, atendente já respondeu, agendamento de outro contato/empresa ou já passado) continua só com a equipe;
//  - com a IA, a resposta ao "confirmo" é personalizada com os dados do agendamento confirmado.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Row[]>(), generateText: vi.fn(), seq: 0, failEmbed: false, moduleOff: false, rpcCalls: [] as { fn: string; args: Record<string, unknown> }[] }));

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
  rpc: async (fn: string, args: Record<string, unknown> = {}) => {
    h.rpcCalls.push({ fn, args });
    if (fn === "change_appointment") {
      const row = (h.tables.get("appointments") ?? []).find((a) => a.id === args.target && a.client_id === args.p_client_id);
      if (row) row.status = args.new_status;
      return { data: null, error: row ? null : { message: "sem linha" } };
    }
    if (fn === "module_gate") return { data: !h.moduleOff, error: null }; // Agenda como módulo comercial: false = desligada (enforcement on)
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
import type { ChannelAdapter, Inbound } from "@/lib/channels/adapter";

const CLIENT = "cli-1";
const CHANNEL = { id: "ch-1", client_id: CLIENT, kind: "simulado", external_id: "sim-1" };
const AUTH = { token: "t", account: "sim-1" };
const table = (n: string) => h.tables.get(n) ?? [];
const sent: { text: string }[] = [];
const adapter: ChannelAdapter = {
  kind: "simulado", capabilities: { maxText: 4000, buttons: false, audio: false },
  parse: () => null,
  typing: async () => undefined,
  send: async (_a, _c, m) => { sent.push({ text: m.text }); return { ok: true, externalId: `out-${sent.length}` }; },
};
const text = (t: string, id = "m-1"): Inbound => ({ externalId: id, from: { id: "5511900000001", name: null }, chatId: "5511900000001", kind: "texto", text: t });

const FUTURE = "2099-10-13T15:00:00.000Z"; // 12:00 em São Paulo
const ASK = { confirmacao: { appointmentId: "ag-1" } };
let statusWrites: string[] = [];
const appointment = () => table("appointments").find((a) => a.id === "ag-1")!;
const conversation = () => table("conversations")[0];
const outgoing = () => table("messages").filter((m) => m.direction === "out");

function seed(opts: { status: "ia" | "humano"; lastOut?: Record<string, unknown> | null; name?: string; appt?: Record<string, unknown> }) {
  h.tables.set("clients", [{ id: CLIENT, slug: "studio", name: "Studio Exemplo", timezone: "America/Sao_Paulo" }]);
  h.tables.set("contacts", [{ id: "ct-1", client_id: CLIENT, name: opts.name ?? "Welbert Lucas", phone: "5511900000001", email: "welbert@exemplo.com" }]);
  h.tables.set("contact_identities", [{ id: "ci-1", client_id: CLIENT, contact_id: "ct-1", channel_kind: "simulado", external_id: "5511900000001" }]);
  h.tables.set("conversations", [{ id: "cv-1", client_id: CLIENT, contact_id: "ct-1", channel_id: CHANNEL.id, status: opts.status, last_message_at: "2026-01-01T00:00:00Z" }]);
  // "status" com contador: cada gravação do status do agendamento fica registrada (prova que não há efeito duplicado).
  const row: Record<string, unknown> = { id: "ag-1", client_id: CLIENT, contact_id: "ct-1", starts_at: FUTURE, offerings: { name: "Avaliação de pele" }, ...opts.appt };
  let status = (opts.appt?.status as string | undefined) ?? "marcado";
  Object.defineProperty(row, "status", { enumerable: true, get: () => status, set: (v: string) => { statusWrites.push(v); status = v; } });
  h.tables.set("appointments", [row]);
  h.tables.set("messages", [
    { id: "m-ask", client_id: CLIENT, conversation_id: "cv-1", channel_id: CHANNEL.id, direction: "out", author: "sistema", body: "Confirma?", payload: opts.lastOut === undefined ? ASK : opts.lastOut, created_at: "2026-01-01T10:00:00Z" },
  ]);
}

beforeEach(() => {
  h.tables.clear(); h.seq = 0; h.failEmbed = false; h.moduleOff = false; h.rpcCalls.length = 0; sent.length = 0; statusWrites = [];
  h.generateText.mockReset();
  vi.stubEnv("GOOGLE_EMBEDDING_KEY", ""); vi.stubEnv("AZURE_TRANSLATOR_KEY", ""); vi.stubEnv("AZURE_SPEECH_KEY", "");
  h.tables.set("ai_settings", [{ client_id: CLIENT, chat_provider: "sistema", fallback: [], provider_models: {}, reply_mode: "cerebro_primeiro", menu_enabled: true, menu_options: null, menu_greeting: null, languages: ["pt"] }]);
  h.tables.set("brain_items", []);
});

describe("Agenda desligada (módulo comercial): a confirmação pela conversa não acontece", () => {
  it("com atendente humano, 'Confirmo' não confirma o agendamento e a conversa segue só com a equipe", async () => {
    seed({ status: "humano" });
    h.moduleOff = true;
    const result = await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"));
    expect(result).toBe("com a equipe");
    expect(appointment().status).toBe("marcado");
    expect(statusWrites).toEqual([]);
    expect(sent).toHaveLength(0);
    expect(conversation().status).toBe("humano");
  });

  it("com a IA, a resposta à pergunta de confirmação deixa de confirmar (a pergunta antiga não vale mais) e nada é gravado no agendamento", async () => {
    seed({ status: "ia" });
    h.moduleOff = true;
    const result = await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"));
    expect(result).not.toBe("confirmou presença");
    expect(appointment().status).toBe("marcado");
    expect(statusWrites).toEqual([]);
    expect(h.rpcCalls.some((c) => c.fn === "module_gate" && (c.args.context === "chat:confirmacao"))).toBe(true);
  });

  it("controle: com o módulo ativo, o mesmo 'Confirmo' com a IA confirma como sempre", async () => {
    seed({ status: "ia" });
    const result = await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"));
    expect(result).toBe("confirmou presença");
    expect(statusWrites).toEqual(["confirmado"]);
  });

  it("só consulta o módulo quando há confirmação pendente (mensagem comum não gera consulta)", async () => {
    seed({ status: "ia", lastOut: null });
    await handleInbound(CHANNEL, adapter, AUTH, text("Qual o horário de vocês?"));
    expect(h.rpcCalls.some((c) => c.fn === "module_gate" && String(c.args.context).startsWith("chat:"))).toBe(false); // (reply:booking-url é outra consulta, do link de agendamento)
  });
});

describe("atendimento humano: confirmação determinística sem tirar o controle do atendente", () => {
  it("'Confirmo' à pergunta do agendador: confirma o agendamento, mantém humano e não manda mensagem nem chama a IA", async () => {
    seed({ status: "humano" });
    const result = await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"));
    expect(result).toBe("com a equipe: presença confirmada");
    expect(appointment().status).toBe("confirmado");
    expect(statusWrites).toEqual(["confirmado"]);
    expect(conversation().status).toBe("humano");
    expect(sent).toHaveLength(0);
    expect(outgoing()).toHaveLength(1); // só a pergunta original
    expect(h.generateText).not.toHaveBeenCalled();
    expect(table("messages").filter((m) => m.direction === "in")).toHaveLength(1); // a mensagem do cliente continua na conversa para a equipe
  });

  it("repetir 'confirmo' não muda nada de novo (já confirmado)", async () => {
    seed({ status: "humano", appt: { status: "confirmado" } });
    await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"));
    expect(statusWrites).toHaveLength(0);
    expect(appointment().status).toBe("confirmado");
    expect(sent).toHaveLength(0);
  });

  it.each([
    ["frase longa com ressalva", "ok, mas posso mudar o horário depois?"],
    ["pergunta", "confirmo? que horas era mesmo"],
    ["recusa", "não vou poder ir"],
    ["conversa solta", "quanto custa a limpeza de pele?"],
  ])("%s: o agendamento fica como está, sem resposta e sem IA", async (_n, said) => {
    seed({ status: "humano" });
    const result = await handleInbound(CHANNEL, adapter, AUTH, text(said));
    expect(result).toBe("com a equipe");
    expect(appointment().status).toBe("marcado");
    expect(statusWrites).toHaveLength(0);
    expect(sent).toHaveLength(0);
    expect(h.generateText).not.toHaveBeenCalled();
    expect(conversation().status).toBe("humano");
  });

  it("o atendente já respondeu depois da pergunta: 'confirmo' é conversa dele, não confirmação automática", async () => {
    seed({ status: "humano" });
    table("messages").push({ id: "m-humano", client_id: CLIENT, conversation_id: "cv-1", channel_id: CHANNEL.id, direction: "out", author: "equipe", body: "Oi! Posso ajudar?", payload: null, created_at: "2026-01-01T10:05:00Z" });
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"))).toBe("com a equipe");
    expect(appointment().status).toBe("marcado");
  });

  it("a última mensagem enviada não é a pergunta de confirmação: nada muda", async () => {
    seed({ status: "humano", lastOut: null });
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"))).toBe("com a equipe");
    expect(appointment().status).toBe("marcado");
  });

  it.each([
    ["de outro contato", { contact_id: "ct-outro" }],
    ["de outra empresa", { client_id: "cli-2" }],
    ["que já começou", { starts_at: "2000-01-01T10:00:00.000Z" }],
    ["cancelado", { status: "cancelado" }],
  ])("agendamento %s: não confirma", async (_n, appt) => {
    seed({ status: "humano", appt });
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"))).toBe("com a equipe");
    expect(appointment().status).toBe((appt as { status?: string }).status ?? "marcado");
    expect(statusWrites).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });
});

describe("atendimento humano: repetição e simultaneidade", () => {
  it("duas mensagens 'Confirmo' ao mesmo tempo: o agendamento muda uma vez só, sem mensagem e sem IA", async () => {
    seed({ status: "humano" });
    const r = await Promise.all([handleInbound(CHANNEL, adapter, AUTH, text("Confirmo", "m-a")), handleInbound(CHANNEL, adapter, AUTH, text("Confirmo", "m-b"))]);
    expect(r).toEqual(["com a equipe: presença confirmada", "com a equipe: presença confirmada"]);
    expect(statusWrites).toEqual(["confirmado"]);
    expect(sent).toHaveLength(0);
    expect(h.generateText).not.toHaveBeenCalled();
    expect(conversation().status).toBe("humano");
  });

  it("'Confirmo' em sequência: a segunda não escreve nada", async () => {
    seed({ status: "humano" });
    await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo", "m-a"));
    await handleInbound(CHANNEL, adapter, AUTH, text("sim", "m-b"));
    expect(statusWrites).toEqual(["confirmado"]);
  });

  it("cancelado antes da resposta do cliente: o cancelamento não é desfeito", async () => {
    seed({ status: "humano" });
    appointment().status = "cancelado"; // a equipe cancelou depois da pergunta
    statusWrites = [];
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"))).toBe("com a equipe");
    expect(appointment().status).toBe("cancelado");
    expect(statusWrites).toHaveLength(0);
  });

  it("pergunta de confirmação cuja entrega falhou: não vale como pergunta", async () => {
    seed({ status: "humano" });
    table("messages")[0].delivery_status = "falhou";
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"))).toBe("com a equipe");
    expect(appointment().status).toBe("marcado");
  });
});

describe("conversa com a IA: confirmação personalizada", () => {
  it("confirma e responde com nome, serviço, dia e hora do agendamento confirmado", async () => {
    seed({ status: "ia" });
    const result = await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"));
    expect(result).toBe("confirmou presença");
    expect(appointment().status).toBe("confirmado");
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("Prontinho, Welbert! Seu horário de Avaliação de pele em 13/10 às 12:00 está confirmado ✅ Te esperamos.");
    expect(sent[0].text).not.toMatch(/ag-1|ct-1|cv-1|confirmado\b.*status|payload/i);
    expect(conversation().status).toBe("ia");
    expect(h.generateText).not.toHaveBeenCalled();
  });

  it("agendamento que não é deste contato: responde que não achou, sem confirmar nada", async () => {
    seed({ status: "ia", appt: { contact_id: "ct-outro" } });
    await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo"));
    expect(appointment().status).toBe("marcado");
    expect(sent[0].text).toMatch(/Não achei mais esse agendamento/);
  });
});
