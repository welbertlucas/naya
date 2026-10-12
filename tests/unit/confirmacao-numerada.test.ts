// Respostas numeradas à confirmação de agendamento (core.ts, banco em memória): 1 confirma, 2 reagenda, 3 cancela; só valem para a pergunta que as mostrava e que é a ÚLTIMA mensagem enviada;
// reagendar e cancelar seguem pedindo as confirmações dos fluxos de sempre; com atendente humano só o "1" confirma, em silêncio.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Row[]>(), generateText: vi.fn(), seq: 0, failEmbed: false, rpcCalls: [] as { fn: string; args: Record<string, unknown> }[], bookingEnabled: true }));

let clock = 0;
const stamp = () => new Date((clock = Math.max(clock + 1, Date.now()))).toISOString();

// Banco em memória com o mesmo jeito de consultar do cliente do Supabase (só o que o núcleo usa).
function builder(table: string) {
  const rows = () => (h.tables.get(table) ?? h.tables.set(table, []).get(table)!);
  const st = { op: "select" as "select" | "insert" | "update" | "delete", payload: null as Row | Row[] | null, filters: [] as ((r: Row) => boolean)[], order: [] as [string, boolean][], limit: Infinity, head: false, count: false };
  const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
  const run = () => {
    if (st.op === "insert") {
      // created_at estritamente crescente: mensagens gravadas no mesmo milissegundo teriam ordem indefinida (o banco real tem microssegundos).
      const made = (Array.isArray(st.payload) ? st.payload : [st.payload!]).map((p) => ({ id: `id-${++h.seq}`, ...p, created_at: stamp() }));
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

// Agenda: o remarcar real (reschedule-chat.ts) lê a configuração e os horários livres; aqui, uma agenda fixa simples.
vi.mock("@/lib/booking", () => ({
  bookingConfig: async () => ({
    client: { id: "cli-1", slug: "studio", name: "Studio Exemplo" },
    settings: { enabled: h.bookingEnabled, needsApproval: false, days: [0, 1, 2, 3, 4, 5, 6], open: "09:00", close: "18:00", step: 30, notice: 2, maxDays: 30 },
    offerings: [{ id: "serv-1", name: "Avaliação de pele", duration: 60 }], professionals: [{ id: "p1", name: "Ana" }], whoDoes: () => [],
  }),
  openDays: () => ["2099-10-13", "2099-10-14", "2099-10-15"],
  daySlots: async () => [{ time: "09:00", professionalId: "p1", held: false }, { time: "10:00", professionalId: "p1", held: false }],
  spIso: (d: string, t: string) => `${d}T${t}:00-03:00`,
  todayIso: () => "2099-10-12",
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
const ASK = { confirmacao: { appointmentId: "ag-1", numbered: true } };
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
  const row: Record<string, unknown> = { id: "ag-1", client_id: CLIENT, contact_id: "ct-1", starts_at: FUTURE, offering_id: "serv-1", professional_id: "p1", offerings: { name: "Avaliação de pele" }, ...opts.appt };
  let status = (opts.appt?.status as string | undefined) ?? "marcado";
  Object.defineProperty(row, "status", { enumerable: true, get: () => status, set: (v: string) => { statusWrites.push(v); status = v; } });
  h.tables.set("appointments", [row]);
  h.tables.set("messages", [
    { id: "m-ask", client_id: CLIENT, conversation_id: "cv-1", channel_id: CHANNEL.id, direction: "out", author: "sistema", body: "Confirma?", payload: opts.lastOut === undefined ? ASK : opts.lastOut, created_at: "2026-01-01T10:00:00Z" },
  ]);
}

beforeEach(() => {
  h.tables.clear(); h.bookingEnabled = true; h.seq = 0; h.failEmbed = false; h.rpcCalls.length = 0; sent.length = 0; statusWrites = [];
  h.generateText.mockReset();
  vi.stubEnv("GOOGLE_EMBEDDING_KEY", ""); vi.stubEnv("AZURE_TRANSLATOR_KEY", ""); vi.stubEnv("AZURE_SPEECH_KEY", "");
  h.tables.set("ai_settings", [{ client_id: CLIENT, chat_provider: "sistema", fallback: [], provider_models: {}, reply_mode: "cerebro_primeiro", menu_enabled: true, menu_options: null, menu_greeting: null, languages: ["pt"] }]);
  h.tables.set("brain_items", []);
});


const lastOut = () => outgoing().at(-1)!;
const payloadOf = (m: Record<string, unknown>) => m.payload as Record<string, unknown>;

describe("conversa com a IA: 1 confirma, 2 reagenda, 3 cancela", () => {
  it("1: confirma o agendamento da pergunta, com a resposta personalizada; repetir não escreve de novo", async () => {
    seed({ status: "ia" });
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("1", "m-1"))).toBe("confirmou presença");
    expect(appointment().status).toBe("confirmado");
    expect(sent[0].text).toContain("Prontinho, Welbert! Seu horário de Avaliação de pele em 13/10 às 12:00 está confirmado");
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("1", "m-2"))).toBeTruthy();
    expect(statusWrites).toEqual(["confirmado"]);
  });
  it("aceita o número com pontuação e o emoji (1., 1), 1️⃣)", async () => {
    for (const t of ["1.", "1)", "1️⃣"]) {
      statusWrites = []; sent.length = 0;
      seed({ status: "ia" });
      await handleInbound(CHANNEL, adapter, AUTH, text(t, `m-${t}`));
      expect(appointment().status).toBe("confirmado");
    }
  });
  it("3: pede a confirmação do cancelamento (não cancela ainda) e só 'sim' cancela, pelo fluxo de sempre", async () => {
    seed({ status: "ia" });
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("3", "m-1"))).toBe("recusa: seguindo");
    expect(appointment().status).toBe("marcado");
    expect(statusWrites).toHaveLength(0);
    expect(sent[0].text).toMatch(/Confirma que quer cancelar Avaliação de pele/);
    expect(payloadOf(lastOut()).reschedule).toMatchObject({ step: "confirmar_cancelar", appointmentId: "ag-1" });
    await handleInbound(CHANNEL, adapter, AUTH, text("sim", "m-2"));
    expect(appointment().status).toBe("cancelado");
    expect(statusWrites).toEqual(["cancelado"]);
  });
  it("3 e depois 'não': o agendamento fica como está", async () => {
    seed({ status: "ia" });
    await handleInbound(CHANNEL, adapter, AUTH, text("3", "m-1"));
    await handleInbound(CHANNEL, adapter, AUTH, text("não", "m-2"));
    expect(appointment().status).toBe("marcado");
    expect(statusWrites).toHaveLength(0);
  });
  it("2: pergunta o novo dia (guardando a pergunta), mostra horários, confirma e só depois remarca", async () => {
    seed({ status: "ia" });
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("2", "m-1"))).toBe("reagendar: seguindo");
    expect(sent[0].text).toMatch(/Para quando você quer remarcar avaliação de pele\?/);
    expect(payloadOf(lastOut()).reschedule).toEqual({ step: "escolher_dia", appointmentId: "ag-1" });
    expect(appointment().starts_at).toBe(FUTURE);
    await handleInbound(CHANNEL, adapter, AUTH, text("amanhã", "m-2")); // o dia vem na resposta seguinte
    expect(sent[1].text).toContain("Horários livres");
    expect(payloadOf(lastOut()).reschedule).toMatchObject({ step: "escolher_horario", appointmentId: "ag-1", day: "2099-10-13" });
    await handleInbound(CHANNEL, adapter, AUTH, text("1", "m-3")); // agora "1" é o horário da lista, não a confirmação
    expect(sent[2].text).toMatch(/Confirmo .* às 09:00/);
    expect(appointment().starts_at).toBe(FUTURE); // ainda não mexeu
    expect(statusWrites).toHaveLength(0);
    await handleInbound(CHANNEL, adapter, AUTH, text("sim", "m-4"));
    expect(appointment().starts_at).toBe("2099-10-13T09:00:00-03:00");
  });
  it("2 e depois uma resposta sem dia: pergunta de novo, sem mudar nada", async () => {
    seed({ status: "ia" });
    await handleInbound(CHANNEL, adapter, AUTH, text("2", "m-1"));
    await handleInbound(CHANNEL, adapter, AUTH, text("não sei ainda", "m-2"));
    expect(appointment().starts_at).toBe(FUTURE);
    expect(statusWrites).toHaveLength(0);
  });
  it("as respostas por texto de sempre continuam: 'Confirmo' confirma, 'não vou poder ir' abre o cancelamento", async () => {
    seed({ status: "ia" });
    await handleInbound(CHANNEL, adapter, AUTH, text("Confirmo", "m-1"));
    expect(appointment().status).toBe("confirmado");
    sent.length = 0; statusWrites = [];
    seed({ status: "ia" });
    await handleInbound(CHANNEL, adapter, AUTH, text("não vou poder ir", "m-2"));
    expect(sent[0].text).toMatch(/Confirma que quer cancelar/);
    expect(appointment().status).toBe("marcado");
  });
  it("sem agendamento online ligado: 2 e 3 vão para a equipe com aviso claro (nunca viram pergunta para a IA) e nada muda", async () => {
    h.bookingEnabled = false;
    seed({ status: "ia" });
    await handleInbound(CHANNEL, adapter, AUTH, text("2", "m-1"));
    expect(sent[0].text).toBe("Para remarcar, fale direto com a equipe por aqui. 😊");
    seed({ status: "ia" }); // a pergunta de confirmação é respondida uma vez: cada resposta precisa de uma pergunta nova
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("3", "m-2"))).toBe("cancelar: com a equipe");
    expect(sent[1].text).toBe("Para cancelar, fale direto com a equipe por aqui. 😊");
    expect(appointment().status).toBe("marcado");
    expect(h.generateText).not.toHaveBeenCalled();
  });
});

describe("quando o número NÃO vale como resposta à confirmação", () => {
  it("pergunta enviada sem as opções numeradas (sem 'numbered'): '1' não confirma", async () => {
    seed({ status: "ia", lastOut: { confirmacao: { appointmentId: "ag-1" } } });
    await handleInbound(CHANNEL, adapter, AUTH, text("1", "m-1"));
    expect(appointment().status).toBe("marcado");
    expect(statusWrites).toHaveLength(0);
  });
  it("a última mensagem enviada não é a pergunta (outra mensagem veio depois): o número não é lido como resposta", async () => {
    seed({ status: "ia" });
    table("messages").push({ id: "m-depois", client_id: CLIENT, conversation_id: "cv-1", channel_id: CHANNEL.id, direction: "out", author: "ia", body: "Posso ajudar com algo mais?", payload: null, created_at: "2026-01-01T10:05:00Z" });
    await handleInbound(CHANNEL, adapter, AUTH, text("1", "m-1"));
    expect(appointment().status).toBe("marcado");
  });
  it("número dentro de frase ou valor que não é 1, 2 ou 3 não é resposta (1 pessoa, 4, 12, 11:00)", async () => {
    for (const t of ["1 pessoa", "4", "12", "11:00", "quero 3 sessões"]) {
      seed({ status: "ia" });
      await handleInbound(CHANNEL, adapter, AUTH, text(t, `m-${t}`));
      expect(appointment().status).toBe("marcado");
      expect(statusWrites).toHaveLength(0);
      statusWrites = [];
    }
  });
  it("agendamento de outro contato ou já iniciado: nada é confirmado; 2 e 3 vão para a equipe", async () => {
    seed({ status: "ia", appt: { contact_id: "ct-outro" } });
    await handleInbound(CHANNEL, adapter, AUTH, text("1", "m-1"));
    expect(sent[0].text).toMatch(/Não achei mais esse agendamento/);
    seed({ status: "ia", appt: { contact_id: "ct-outro" } });
    await handleInbound(CHANNEL, adapter, AUTH, text("3", "m-2"));
    expect(sent[1].text).toBe("Para cancelar, fale direto com a equipe por aqui. 😊");
    expect(appointment().status).toBe("marcado");
    seed({ status: "ia", appt: { starts_at: "2000-01-01T10:00:00.000Z" } });
    sent.length = 0;
    await handleInbound(CHANNEL, adapter, AUTH, text("1", "m-3"));
    expect(sent[0].text).toMatch(/Não achei mais esse agendamento/);
    expect(appointment().status).toBe("marcado");
  });
  it("outra empresa não é afetada: agendamento da outra empresa com o mesmo id não muda", async () => {
    seed({ status: "ia", appt: { client_id: "cli-2" } });
    await handleInbound(CHANNEL, adapter, AUTH, text("1", "m-1"));
    expect(appointment().status).toBe("marcado");
    expect(statusWrites).toHaveLength(0);
  });
});

describe("atendimento humano: só o '1' confirma, em silêncio", () => {
  it("1: confirma sem mensagem, sem IA e com o status humano preservado", async () => {
    seed({ status: "humano" });
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("1"))).toBe("com a equipe: presença confirmada");
    expect(appointment().status).toBe("confirmado");
    expect(conversation().status).toBe("humano");
    expect(sent).toHaveLength(0);
    expect(h.generateText).not.toHaveBeenCalled();
  });
  it("2 e 3 ficam com o atendente: nada muda, nada é enviado", async () => {
    for (const t of ["2", "3"]) {
      seed({ status: "humano" });
      expect(await handleInbound(CHANNEL, adapter, AUTH, text(t, `m-${t}`))).toBe("com a equipe");
      expect(appointment().status).toBe("marcado");
      expect(sent).toHaveLength(0);
    }
    expect(statusWrites).toHaveLength(0);
  });
  it("pergunta sem as opções numeradas: '1' não confirma (só as respostas por texto de antes)", async () => {
    seed({ status: "humano", lastOut: { confirmacao: { appointmentId: "ag-1" } } });
    expect(await handleInbound(CHANNEL, adapter, AUTH, text("1"))).toBe("com a equipe");
    expect(appointment().status).toBe("marcado");
  });
  it("1 repetido ou simultâneo muda o agendamento uma vez só", async () => {
    seed({ status: "humano" });
    await Promise.all([handleInbound(CHANNEL, adapter, AUTH, text("1", "m-a")), handleInbound(CHANNEL, adapter, AUTH, text("1", "m-b"))]);
    expect(statusWrites).toEqual(["confirmado"]);
  });
});
