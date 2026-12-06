// F44 T8: a rota de produção do gateway entrega ao núcleo só nos canais com settings.ai_reply. Banco em memória; núcleo (handleInbound) simulado; sem IA real nem Evolution.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encrypt } from "@/lib/secrets";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  tables: new Map<string, Row[]>(), pending: [] as Promise<unknown>[], seq: 0,
  handleInbound: vi.fn(async (..._a: unknown[]) => "respondeu"), channelAuth: vi.fn(async (..._a: unknown[]) => ({ token: "{}", account: "x" }) as { token: string; account: string } | null),
  findContact: vi.fn(async () => ({ id: "contato-1", isNew: false })), download: vi.fn(async () => null), recognize: vi.fn(async () => null),
}));
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => { h.pending.push(fn()); } }));
vi.mock("@/lib/core", async (orig) => ({ ...(await orig<typeof import("@/lib/core")>()), handleInbound: h.handleInbound, channelAuth: h.channelAuth, findContact: h.findContact }));
vi.mock("@/lib/channels/whatsapp-gateway", () => ({ whatsappGateway: { kind: "whatsapp_gateway", download: h.download } }));
vi.mock("@/lib/speech", () => ({ recognize: h.recognize, speechConfigured: () => true }));

function builder(table: string) {
  const rows = () => (h.tables.get(table) ?? h.tables.set(table, []).get(table)!);
  const st = { op: "select", payload: null as Row | null, filters: [] as ((r: Row) => boolean)[], head: false, error: null as { code: string } | null };
  const run = (): Row[] => {
    if (st.op === "insert") {
      if (table === "messages" && rows().some((r) => r.channel_id === st.payload!.channel_id && r.external_id === st.payload!.external_id)) { st.error = { code: "23505" }; return []; }
      const made = { id: `id-${++h.seq}`, created_at: new Date().toISOString(), ...st.payload! };
      rows().push(made);
      return [made];
    }
    const hit = rows().filter((r) => st.filters.every((f) => f(r)));
    if (st.op === "update") hit.forEach((r) => Object.assign(r, st.payload));
    return hit;
  };
  const out = (single: boolean) => { const d = run(); return { data: single ? d[0] ?? null : d, error: st.error, count: d.length }; };
  const q: Record<string, unknown> = {
    select: (_c?: string, o?: { head?: boolean }) => { st.head = !!o?.head; return q; },
    insert: (p: Row) => { st.op = "insert"; st.payload = p; return q; },
    update: (p: Row) => { st.op = "update"; st.payload = p; return q; },
    eq: (c: string, v: unknown) => { st.filters.push((r) => r[c] === v); return q; },
    neq: (c: string, v: unknown) => { st.filters.push((r) => r[c] !== v); return q; },
    like: (c: string, v: string) => { st.filters.push((r) => String(r[c] ?? "").startsWith(v.replace("%", ""))); return q; },
    gte: (c: string, v: string) => { st.filters.push((r) => String(r[c]) >= v); return q; },
    order: () => q, limit: () => q,
    maybeSingle: async () => out(true), single: async () => out(true),
    then: (ok: (v: unknown) => unknown) => Promise.resolve(st.head ? { data: null, error: null, count: run().length } : out(false)).then(ok),
  };
  return q;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder, storage: { from: () => ({ upload: async () => ({ error: null }) }) } }) }));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CH_A = "11111111-1111-4111-8111-111111111111", CH_B = "22222222-2222-4222-8222-222222222222";
const SECRET_A = "segredo-da-empresa-a-com-bastante-texto", SECRET_B = "segredo-da-empresa-b-com-bastante-texto";
const msgs = () => (h.tables.get("messages") ?? h.tables.set("messages", []).get("messages")!);

function seed(aSettings: unknown, bSettings: unknown = {}) {
  h.tables.clear(); h.seq = 0;
  h.tables.set("gateway_instances", [
    { client_id: A, channel_id: CH_A, driver: "evolution", instance_name: "inst-a" },
    { client_id: B, channel_id: CH_B, driver: "evolution", instance_name: "inst-b" },
  ]);
  const ch = (id: string, client: string, settings: unknown) => ({ id, client_id: client, kind: "whatsapp_gateway", external_id: `gw-${id.slice(0, 4)}`, active: true, settings });
  h.tables.set("channels", [ch(CH_A, A, aSettings), ch(CH_B, B, bSettings)]);
  const sec = (id: string, client: string, v: string) => ({ client_id: client, owner_kind: "channel", owner_id: id, name: "webhook_secret", value_enc: encrypt(v) });
  h.tables.set("secrets", [sec(CH_A, A, SECRET_A), sec(CH_B, B, SECRET_B)]);
  h.tables.set("contact_identities", [{ client_id: A, channel_kind: "whatsapp_gateway", external_id: "5511900000001", contact_id: "contato-existente" }]);
}

const fx = (n: string, instance = "inst-a") => ({ ...JSON.parse(readFileSync(join(__dirname, "fixtures", "evolution", `${n}.json`), "utf8")), instance });
const req = (body: unknown, secret = SECRET_A) =>
  new Request("http://localhost/api/webhooks/gateway", { method: "POST", headers: { "content-type": "application/json", "x-naya-gateway-secret": secret }, body: JSON.stringify(body) });
async function call(r: Request) {
  const { POST } = await import("@/app/api/webhooks/gateway/route");
  const res = await POST(r);
  await Promise.all(h.pending.splice(0));
  return res;
}
// Rota com fromMe e a flag ligada: a espera do eco roda com timers falsos.
async function callWithGrace(r: Request, during?: () => void) {
  const { ECHO_GRACE_MS } = await import("@/lib/gateway/reply");
  const { POST } = await import("@/app/api/webhooks/gateway/route");
  const res = await POST(r);
  await vi.advanceTimersByTimeAsync(ECHO_GRACE_MS / 2);
  during?.();
  await vi.advanceTimersByTimeAsync(ECHO_GRACE_MS);
  await Promise.all(h.pending.splice(0));
  return res;
}
const aiRow = (externalId: string) => ({ client_id: A, conversation_id: "c1", channel_id: CH_A, direction: "out", author: "ia", body: "resposta", external_id: externalId, delivery_status: "enviada" });

beforeEach(() => { h.handleInbound.mockClear(); h.channelAuth.mockClear(); h.findContact.mockClear(); h.channelAuth.mockResolvedValue({ token: "{}", account: "x" }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("T8: flag ai_reply", () => {
  it("só ai_reply === true liga (ausente, false, texto e settings estranhas ficam desligadas)", async () => {
    const { aiReplyEnabled } = await import("@/lib/gateway/reply");
    expect([aiReplyEnabled({ ai_reply: true }), aiReplyEnabled({}), aiReplyEnabled(null), aiReplyEnabled({ ai_reply: "true" }), aiReplyEnabled({ ai_reply: 1 }), aiReplyEnabled([true])]).toEqual([true, false, false, false, false, false]);
  });
  it("desligada: só grava como antes (sem handleInbound, sem espera)", async () => {
    seed({});
    expect((await call(req(fx("texto")))).status).toBe(200);
    expect(h.handleInbound).not.toHaveBeenCalled();
    expect(msgs()).toHaveLength(1);
    expect(msgs()[0]).toMatchObject({ direction: "in", author: "contato", client_id: A, channel_id: CH_A });
  });
  it("desligada: fromMe grava na hora, sem esperar", async () => {
    seed({}); vi.useFakeTimers();
    const p = call(req(fx("enviada-por-nos")));
    await Promise.resolve();
    await expect(p).resolves.toBeDefined(); // nenhum timer avançado: não houve espera
    expect(msgs()[0]).toMatchObject({ direction: "out", author: "equipe" });
  });
});

describe("T8: mensagem do cliente com a flag ligada", () => {
  it("texto: handleInbound uma vez, com o canal do banco, o adaptador do gateway e a credencial; a rota não grava antes", async () => {
    seed({ ai_reply: true });
    expect((await call(req({ ...fx("texto"), client_id: B }))).status).toBe(200);
    expect(h.handleInbound).toHaveBeenCalledTimes(1);
    const [channel, adapter, auth, msg] = h.handleInbound.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>, unknown, Record<string, unknown>];
    expect(channel).toMatchObject({ id: CH_A, client_id: A, kind: "whatsapp_gateway" }); // client_id da linha do canal, nunca do payload
    expect(adapter.kind).toBe("whatsapp_gateway");
    expect(auth).toEqual({ token: "{}", account: "x" });
    expect(msg.externalId).toMatch(/^evolution:/);
    expect(msgs()).toHaveLength(0); // quem grava é o núcleo
  });
  it("áudio: vai ao núcleo, sem baixar, guardar nem transcrever pela rota", async () => {
    seed({ ai_reply: true });
    await call(req(fx("audio")));
    expect(h.handleInbound).toHaveBeenCalledTimes(1);
    expect(h.download).not.toHaveBeenCalled();
    expect(h.recognize).not.toHaveBeenCalled();
  });
  it("empresa B (flag desligada) com a flag da A ligada: o evento de B só grava, em B", async () => {
    seed({ ai_reply: true }, {});
    await call(req(fx("texto", "inst-b"), SECRET_B));
    expect(h.handleInbound).not.toHaveBeenCalled();
    expect(msgs()[0]).toMatchObject({ client_id: B, channel_id: CH_B });
  });
  it("segredo errado ou instância de outra empresa: 401 e o núcleo não é chamado", async () => {
    seed({ ai_reply: true });
    expect((await call(req(fx("texto"), "errado-errado-errado-errado"))).status).toBe(401);
    expect((await call(req(fx("texto", "inst-b")))).status).toBe(401);
    expect(h.handleInbound).not.toHaveBeenCalled();
  });
  it("sem credencial do canal: não chama o núcleo, 200, e o log traz só o id do canal", async () => {
    seed({ ai_reply: true }); h.channelAuth.mockResolvedValue(null);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await call(req(fx("texto")))).status).toBe(200);
    expect(h.handleInbound).not.toHaveBeenCalled();
    expect(JSON.stringify(err.mock.calls)).toContain(CH_A);
  });
  it("falha do núcleo: 200 e o log não traz o texto da mensagem", async () => {
    seed({ ai_reply: true }); h.handleInbound.mockRejectedValueOnce(new Error("quebrou"));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await call(req(fx("texto")))).status).toBe(200);
    expect(JSON.stringify(err.mock.calls)).not.toContain(JSON.parse(readFileSync(join(__dirname, "fixtures", "evolution", "texto.json"), "utf8")).data.message.conversation);
  });
  it("sem conteúdo útil (grupo, status, reação) e connection.update: o núcleo não é chamado", async () => {
    seed({ ai_reply: true });
    for (const n of ["grupo", "status", "reacao", "conexao"]) await call(req(fx(n)));
    expect(h.handleInbound).not.toHaveBeenCalled();
  });
});

describe("T8: fromMe com a flag ligada (eco da Naya x mensagem da equipe)", () => {
  it("nunca chama o núcleo nem envia", async () => {
    seed({ ai_reply: true }); vi.useFakeTimers();
    await callWithGrace(req(fx("enviada-por-nos")));
    expect(h.handleInbound).not.toHaveBeenCalled();
  });
  it("eco DEPOIS da persistência: já existe a linha da IA, nada é gravado e não espera", async () => {
    seed({ ai_reply: true }); vi.useFakeTimers();
    msgs().push(aiRow("evolution:ID0015"));
    const sleeps = vi.fn(async () => undefined);
    const { ingestTeamMessage } = await import("@/lib/gateway/reply");
    const { evolutionDriver } = await import("@/lib/gateway/evolution");
    const parsed = evolutionDriver.parseWebhook(fx("enviada-por-nos")).message!;
    await expect(ingestTeamMessage({ id: CH_A, client_id: A, kind: "whatsapp_gateway", external_id: null }, parsed, sleeps)).resolves.toBe("eco");
    expect(sleeps).not.toHaveBeenCalled();
    expect(msgs()).toHaveLength(1); expect(msgs()[0].author).toBe("ia");
  });
  it("eco ANTES da persistência: espera, a linha da IA entra no intervalo e continua uma só, como IA", async () => {
    seed({ ai_reply: true }); vi.useFakeTimers();
    await callWithGrace(req(fx("enviada-por-nos")), () => msgs().push(aiRow("evolution:ID0015"))); // o núcleo grava a resposta durante a espera
    const rows = msgs().filter((m) => m.external_id === "evolution:ID0015");
    expect(rows).toHaveLength(1);
    expect(rows[0].author).toBe("ia");
  });
  it("mensagem real da equipe (nunca vira linha da IA): gravada como equipe/celular só depois da espera", async () => {
    seed({ ai_reply: true }); vi.useFakeTimers();
    const { POST } = await import("@/app/api/webhooks/gateway/route");
    const { ECHO_GRACE_MS } = await import("@/lib/gateway/reply");
    await POST(req(fx("enviada-por-nos")));
    await vi.advanceTimersByTimeAsync(ECHO_GRACE_MS - 1);
    expect(msgs()).toHaveLength(0); // ainda esperando
    await vi.advanceTimersByTimeAsync(2);
    await Promise.all(h.pending.splice(0));
    expect(msgs()).toHaveLength(1);
    expect(msgs()[0]).toMatchObject({ direction: "out", author: "equipe", payload: { origin: "celular" } });
  });
  it("F55: resposta da equipe pelo celular passa a conversa para humano (só a da própria empresa e só se estava com a IA)", async () => {
    seed({ ai_reply: true }); vi.useFakeTimers();
    const outra = { id: "conv-b", client_id: B, contact_id: "contato-existente", channel_id: CH_B, status: "ia" };
    h.tables.set("conversations", [{ id: "conv-a", client_id: A, contact_id: "contato-existente", channel_id: CH_A, status: "ia" }, outra]);
    const body = fx("enviada-por-nos"); body.data.key.id = "2A" + "F".repeat(18); // formato real de celular visto em produção
    await callWithGrace(req(body));
    const conv = h.tables.get("conversations")!.find((r) => r.id === "conv-a")!;
    expect(conv).toMatchObject({ status: "humano", summary: "A equipe respondeu pelo celular." });
    expect(conv.handoff_at).toEqual(expect.any(String));
    expect(h.tables.get("conversations")!.find((r) => r.id === "conv-b")).toMatchObject({ status: "ia" }); // outra empresa intacta
    expect(h.tables.get("conversations")!.find((r) => r.id === "conv-b")).not.toHaveProperty("summary");
  });
  it("F55: eco da Naya (mesmo formato do WhatsApp Web) não tira a conversa da IA", async () => {
    for (const id of ["3EB0" + "E".repeat(18), "3E" + "A".repeat(20)]) {
      seed({ ai_reply: true }); vi.useFakeTimers();
      h.tables.set("conversations", [{ id: "conv-a", client_id: A, contact_id: "contato-existente", channel_id: CH_A, status: "ia" }]);
      const body = fx("enviada-por-nos"); body.data.key.id = id;
      await callWithGrace(req(body));
      expect(h.tables.get("conversations")![0]).toMatchObject({ status: "ia" });
      vi.useRealTimers();
    }
  });
  it("F55: conversa já com humano não é regravada (não muda o horário do repasse nem o resumo)", async () => {
    const { takeOverFromPhone } = await import("@/lib/gateway/reply");
    seed({ ai_reply: true });
    h.tables.set("conversations", [{ id: "conv-a", client_id: A, channel_id: CH_A, status: "humano", handoff_at: "antes", summary: "resumo antigo" }]);
    expect(await takeOverFromPhone({ id: CH_A, client_id: A }, "conv-a")).toBe(false);
    expect(h.tables.get("conversations")![0]).toMatchObject({ status: "humano", handoff_at: "antes", summary: "resumo antigo" });
    expect(await takeOverFromPhone({ id: CH_B, client_id: B }, "conv-a")).toBe(false); // canal/empresa de outra conta
  });
  it("a espera é curta e fica num ponto só", async () => {
    const { ECHO_GRACE_MS } = await import("@/lib/gateway/reply");
    expect(ECHO_GRACE_MS).toBeLessThanOrEqual(3000);
  });
});
