// F44: webhook definitivo do gateway (POST /api/webhooks/gateway). Banco em memória; sem Evolution real, sem IA, sem envio.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encrypt } from "@/lib/secrets";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  tables: new Map<string, Row[]>(), pending: [] as Promise<unknown>[], seq: 0, findContact: vi.fn(async () => ({ id: "contato-1", isNew: false })),
  channelAuth: vi.fn(async () => ({ token: "{}", account: "x" })), download: vi.fn(async () => ({ data: new Uint8Array([1, 2, 3]), mime: "audio/ogg" }) as { data: Uint8Array; mime: string } | null),
  recognize: vi.fn(async () => "oi, quero agendar" as string | null), speechOn: true,
  chat: vi.fn(async () => { throw new Error("IA generativa não deve ser chamada"); }), transcribe: vi.fn(async () => { throw new Error("IA generativa não deve ser chamada"); }),
}));
vi.mock("@/lib/ai", async (orig) => ({ ...(await orig<typeof import("@/lib/ai")>()), chat: h.chat, transcribe: h.transcribe }));
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => { h.pending.push(fn()); } }));
// Núcleo de verdade (inclusive storeInboundAudio, o mecanismo de guardar áudio); só a busca de contato e a credencial são trocadas.
vi.mock("@/lib/core", async (orig) => ({ ...(await orig<typeof import("@/lib/core")>()), findContact: h.findContact, channelAuth: h.channelAuth }));
vi.mock("@/lib/channels/whatsapp-gateway", () => ({ whatsappGateway: { download: h.download } }));
vi.mock("@/lib/speech", () => ({ recognize: h.recognize, speechConfigured: () => h.speechOn }));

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
const storage = vi.hoisted(() => ({ uploads: [] as { bucket: string; path: string; size: number; contentType?: string }[], fail: false, publicUrlCalls: 0 }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: builder,
    storage: { from: (bucket: string) => ({
      upload: async (path: string, data: Uint8Array, o?: { contentType?: string }) => {
        if (storage.fail) return { error: { message: "falhou" } };
        storage.uploads.push({ bucket, path, size: data.byteLength, contentType: o?.contentType });
        return { error: null };
      },
      getPublicUrl: () => { storage.publicUrlCalls++; return { data: { publicUrl: "x" } }; },
    }) },
  }),
}));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CH_A = "11111111-1111-4111-8111-111111111111", CH_B = "22222222-2222-4222-8222-222222222222";
const SECRET_A = "segredo-da-empresa-a-com-bastante-texto", SECRET_B = "segredo-da-empresa-b-com-bastante-texto";
const msgs = () => h.tables.get("messages") ?? [];

function seed() {
  h.tables.clear(); h.seq = 0;
  h.tables.set("gateway_instances", [
    { client_id: A, channel_id: CH_A, driver: "evolution", instance_name: "inst-a" },
    { client_id: B, channel_id: CH_B, driver: "evolution", instance_name: "inst-b" },
    { client_id: A, channel_id: CH_B, driver: "evolution", instance_name: "inst-x" }, // inconsistente: empresa A apontando para canal da B
  ]);
  const ch = (id: string, client: string, extra: Row = {}) => ({ id, client_id: client, kind: "whatsapp_gateway", external_id: `gw-${id.slice(0, 4)}`, active: true, ...extra });
  h.tables.set("channels", [ch(CH_A, A), ch(CH_B, B)]);
  const sec = (id: string, client: string, v: string) => ({ client_id: client, owner_kind: "channel", owner_id: id, name: "webhook_secret", value_enc: encrypt(v) });
  h.tables.set("secrets", [sec(CH_A, A, SECRET_A), sec(CH_B, B, SECRET_B)]);
}

const fx = (n: string, instance = "inst-a") => ({ ...JSON.parse(readFileSync(join(__dirname, "fixtures", "evolution", `${n}.json`), "utf8")), instance });
const req = (body: unknown, headers: Record<string, string> = { "x-naya-gateway-secret": SECRET_A }, url = "http://localhost/api/webhooks/gateway") =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
async function call(r: Request) {
  const { POST } = await import("@/app/api/webhooks/gateway/route");
  const res = await POST(r);
  await Promise.all(h.pending.splice(0));
  return res;
}
beforeEach(() => {
  seed(); h.findContact.mockClear(); h.channelAuth.mockClear(); h.download.mockClear(); h.recognize.mockClear(); h.chat.mockClear(); h.transcribe.mockClear(); h.speechOn = true; storage.uploads.length = 0; storage.fail = false; storage.publicUrlCalls = 0;
  h.tables.set("contact_identities", [{ client_id: A, channel_kind: "whatsapp_gateway", external_id: "5511900000001", contact_id: "contato-existente" }]);
});
afterEach(() => vi.restoreAllMocks());

describe("webhook do gateway: autenticação e empresa", () => {
  it("sem o cabeçalho de segredo: 401, nada gravado (segredo na URL não vale)", async () => {
    expect((await call(req(fx("texto"), {}))).status).toBe(401);
    expect((await call(req(fx("texto"), {}, `http://localhost/api/webhooks/gateway?secret=${SECRET_A}&x-naya-gateway-secret=${SECRET_A}`))).status).toBe(401);
    expect(msgs()).toHaveLength(0);
  });
  it("segredo inválido: 401", async () => {
    expect((await call(req(fx("texto"), { "x-naya-gateway-secret": "errado" }))).status).toBe(401);
    expect((await call(req(fx("texto"), { "x-naya-gateway-secret": SECRET_A + "x" }))).status).toBe(401);
    expect(msgs()).toHaveLength(0);
  });
  it("instância inexistente, ausente ou com nome estranho: 401, a mesma resposta", async () => {
    expect((await call(req(fx("texto", "nao-existe")))).status).toBe(401);
    expect((await call(req({ ...fx("texto"), instance: undefined }))).status).toBe(401);
    expect((await call(req(fx("texto", "../x")))).status).toBe(401);
    expect(msgs()).toHaveLength(0);
  });
  it("instância de outra empresa com o segredo desta: 401; com o segredo certo dela, grava na empresa DELA", async () => {
    expect((await call(req(fx("texto", "inst-b")))).status).toBe(401);
    expect(msgs()).toHaveLength(0);
    expect((await call(req(fx("texto", "inst-b"), { "x-naya-gateway-secret": SECRET_B }))).status).toBe(200);
    expect(msgs()).toMatchObject([{ client_id: B, channel_id: CH_B }]);
  });
  it("instância cuja empresa não confere com a do canal: 401", async () => {
    expect((await call(req(fx("texto", "inst-x")))).status).toBe(401);
    expect(msgs()).toHaveLength(0);
  });
  it("canal desativado ou sem segredo gravado: 401", async () => {
    h.tables.get("channels")![0].active = false;
    expect((await call(req(fx("texto")))).status).toBe(401);
    seed(); h.tables.set("secrets", []);
    expect((await call(req(fx("texto")))).status).toBe(401);
  });
  it("o client_id do payload é ignorado: vale o da gateway_instance", async () => {
    expect((await call(req({ ...fx("texto"), client_id: B, clientId: B, data: { ...fx("texto").data, client_id: B } }))).status).toBe(200);
    expect(msgs()).toMatchObject([{ client_id: A, channel_id: CH_A }]);
  });
});

describe("webhook do gateway: tamanho", () => {
  it("corpo acima de 256 KB: 413, pelo cabeçalho ou pelo tamanho real", async () => {
    const big = { ...fx("texto"), lixo: "x".repeat(256 * 1024 + 1) };
    expect((await call(req(big))).status).toBe(413);
    const r = new Request("http://localhost/api/webhooks/gateway", { method: "POST", headers: { "x-naya-gateway-secret": SECRET_A, "content-length": "999999" }, body: "{}" });
    expect((await call(r)).status).toBe(413);
    expect(msgs()).toHaveLength(0);
  });
  it("exatamente no limite passa; JSON inválido: 400", async () => {
    const base = JSON.stringify({ ...fx("texto"), pad: "" });
    const pad = "x".repeat(256 * 1024 - base.length);
    expect((await call(req(JSON.stringify({ ...fx("texto"), pad })))).status).toBe(200);
    expect((await call(req("{não é json"))).status).toBe(400);
  });
});

describe("webhook do gateway: mensagens", () => {
  it("messages.upsert de texto: grava no histórico como mensagem do contato, com o id da Evolution e o horário do WhatsApp", async () => {
    const ts = Math.floor(Date.now() / 1000) - 120;
    const body = fx("texto");
    const res = await call(req({ ...body, data: { ...body.data, messageTimestamp: ts } }));
    expect(res.status).toBe(200);
    expect(msgs()).toEqual([expect.objectContaining({
      client_id: A, channel_id: CH_A, direction: "in", author: "contato", kind: "texto", body: "texto de exemplo", external_id: "evolution:ID0001", created_at: new Date(ts * 1000).toISOString(),
    })]);
    expect(h.tables.get("conversations")).toMatchObject([{ client_id: A, contact_id: "contato-1", channel_id: CH_A, status: "ia" }]);
    expect(h.findContact).toHaveBeenCalledWith(expect.anything(), A, "whatsapp_gateway", expect.objectContaining({ externalId: "evolution:ID0001" }));
  });
  it("horário do WhatsApp implausível (muito antigo) não é usado: vale o de agora", async () => {
    await call(req(fx("texto"))); // a amostra tem horário de 2025
    expect(Date.now() - Date.parse(String(msgs()[0].created_at))).toBeLessThan(10_000);
  });
  it("fromMe de contato JÁ existente: grava como mensagem da EQUIPE (saída, origem celular), sem criar contato", async () => {
    expect((await call(req(fx("enviada-por-nos")))).status).toBe(200);
    expect(msgs()).toEqual([expect.objectContaining({ direction: "out", author: "equipe", body: "texto de exemplo", external_id: "evolution:ID0015", payload: { origin: "celular" }, delivery_status: "enviada" })]);
    expect(h.tables.get("conversations")).toMatchObject([{ contact_id: "contato-existente", channel_id: CH_A }]);
    expect(h.findContact).not.toHaveBeenCalled();
  });
  it("fromMe de contato que NÃO existe: não cria contato nem conversa e não grava mensagem (200)", async () => {
    h.tables.set("contact_identities", []);
    expect((await call(req(fx("enviada-por-nos")))).status).toBe(200);
    expect(msgs()).toHaveLength(0);
    expect(h.tables.get("conversations") ?? []).toHaveLength(0);
    expect(h.findContact).not.toHaveBeenCalled();
  });
  it("fromMe de contato existente em OUTRA empresa não conta: a identidade é procurada só na empresa da instância", async () => {
    h.tables.set("contact_identities", [{ client_id: B, channel_kind: "whatsapp_gateway", external_id: "5511900000001", contact_id: "contato-da-b" }]);
    await call(req(fx("enviada-por-nos")));
    expect(msgs()).toHaveLength(0);
  });
  it("sem texto: áudio, imagem, documento e localização ficam no histórico com o tipo e um marcador; só o áudio é baixado e guardado", async () => {
    for (const n of ["audio", "imagem-legenda", "documento", "localizacao"]) expect((await call(req(fx(n)))).status).toBe(200);
    expect(msgs().map((m) => m.kind)).toEqual(["audio", "imagem", "arquivo", "arquivo"]);
    for (const m of msgs()) { expect(String(m.body).length).toBeGreaterThan(0); expect(JSON.stringify(m)).not.toContain("mediaKey"); }
    for (const m of msgs().slice(1)) expect(m.media_path).toBeUndefined();
    expect(String(msgs()[0].body)).toMatch(/^🎤 Áudio/);
    expect(h.download).toHaveBeenCalledTimes(1);
    expect(storage.uploads).toHaveLength(1);
  });
  it("áudio: o arquivo vai para o bucket PRIVADO conversas, na pasta da empresa e da conversa, e messages.media_path aponta para ele (nunca URL pública)", async () => {
    await call(req(fx("audio")));
    const conv = String(h.tables.get("conversations")![0].id);
    expect(storage.uploads).toEqual([{ bucket: "conversas", path: expect.stringMatching(new RegExp(`^${A}/${conv}/[0-9a-f-]{36}\\.ogg$`)), size: 3, contentType: "audio/ogg" }]);
    expect(msgs()[0].media_path).toBe(storage.uploads[0].path);
    expect(storage.publicUrlCalls).toBe(0);
    expect(JSON.stringify(msgs()[0])).not.toMatch(/https?:\/\//);
  });
  it("o arquivo é guardado na pasta da empresa DA INSTÂNCIA (outra empresa, outra pasta)", async () => {
    await call(req(fx("audio", "inst-b"), { "x-naya-gateway-secret": SECRET_B }));
    expect(storage.uploads[0].path.startsWith(`${B}/`)).toBe(true);
  });
  it("áudio: grava a mensagem, baixa só em memória e o Azure Speech devolve a transcrição na MESMA mensagem (canal + id da Evolution)", async () => {
    expect((await call(req(fx("audio")))).status).toBe(200);
    expect(msgs()).toHaveLength(1);
    expect(msgs()[0]).toMatchObject({ kind: "audio", external_id: "evolution:ID0004", transcript: "oi, quero agendar" });
    expect(h.download).toHaveBeenCalledTimes(1);
    expect(h.recognize).toHaveBeenCalledWith(expect.objectContaining({ clientId: A, mime: "audio/ogg", lang: null }));
  });
  it("a transcrição roda DEPOIS da resposta: o webhook responde antes de baixar ou transcrever", async () => {
    let release: () => void = () => undefined;
    h.recognize.mockImplementationOnce(() => new Promise((r) => { release = () => r("texto"); }));
    const { POST } = await import("@/app/api/webhooks/gateway/route");
    const res = await POST(req(fx("audio")));
    expect(res.status).toBe(200);
    expect(msgs()[0]?.transcript).toBeUndefined(); // ainda não transcrito quando a resposta já saiu
    await vi.waitFor(() => expect(h.recognize).toHaveBeenCalled());
    release();
    await Promise.all(h.pending.splice(0));
    expect(msgs()[0].transcript).toBe("texto");
  });
  it("áudio sem Azure configurado: a mensagem e o arquivo ficam guardados, sem transcrição e sem chamar o Azure", async () => {
    h.speechOn = false;
    expect((await call(req(fx("audio")))).status).toBe(200);
    expect(msgs()).toHaveLength(1); expect(msgs()[0].transcript).toBeUndefined(); expect(msgs()[0].media_path).toBeDefined();
    expect(h.recognize).not.toHaveBeenCalled();
  });
  it("formato que o Azure não aceita (o reconhecedor devolve nada): não quebra, mensagem e arquivo ficam, sem transcrição e sem plano B de IA", async () => {
    h.download.mockResolvedValueOnce({ data: new Uint8Array([1]), mime: "audio/mp4" });
    h.recognize.mockResolvedValueOnce(null);
    expect((await call(req(fx("audio")))).status).toBe(200);
    expect(msgs()).toHaveLength(1); expect(msgs()[0].transcript).toBeUndefined();
    expect(storage.uploads[0].path).toMatch(/\.m4a$/);
    expect(h.recognize).toHaveBeenCalledTimes(1);
  });
  it("falha de transcrição (erro do Azure) não remove a mensagem nem o arquivo", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    h.recognize.mockRejectedValueOnce(new Error("azure fora"));
    expect((await call(req(fx("audio")))).status).toBe(200);
    expect(msgs()).toHaveLength(1); expect(msgs()[0].transcript).toBeUndefined(); expect(msgs()[0].media_path).toBeDefined();
  });
  it("falha ao baixar: a mensagem fica gravada, sem arquivo e sem transcrição", async () => {
    h.download.mockResolvedValueOnce(null);
    expect((await call(req(fx("audio")))).status).toBe(200);
    expect(msgs()).toHaveLength(1); expect(msgs()[0].media_path).toBeUndefined(); expect(msgs()[0].transcript).toBeUndefined();
    expect(h.recognize).not.toHaveBeenCalled(); expect(storage.uploads).toHaveLength(0);
  });
  it("falha ao guardar o arquivo: a transcrição continua e a mensagem não é perdida", async () => {
    storage.fail = true;
    expect((await call(req(fx("audio")))).status).toBe(200);
    expect(msgs()[0]).toMatchObject({ transcript: "oi, quero agendar" }); expect(msgs()[0].media_path).toBeUndefined();
  });
  it("áudio repetido (mesmo id): não baixa nem transcreve de novo", async () => {
    await call(req(fx("audio"))); await call(req(fx("audio")));
    expect(msgs()).toHaveLength(1);
    expect(h.download).toHaveBeenCalledTimes(1);
    expect(h.recognize).toHaveBeenCalledTimes(1);
    expect(storage.uploads).toHaveLength(1);
  });
  it("áudio enviado pela equipe (fromMe) não é transcrito", async () => {
    const f = fx("audio");
    await call(req({ ...f, data: { ...f.data, key: { ...f.data.key, fromMe: true } } }));
    expect(msgs()[0]).toMatchObject({ author: "equipe", kind: "audio" });
    expect(h.download).not.toHaveBeenCalled(); expect(storage.uploads).toHaveLength(0);
  });
  it("nunca chama IA generativa: o único reconhecedor usado é o Azure (recognize)", async () => {
    await call(req(fx("audio")));
    expect(h.recognize).toHaveBeenCalledTimes(1);
    h.recognize.mockResolvedValueOnce(null); // mesmo quando o Azure não entende, não há plano B de IA
    const f2 = fx("audio");
    await call(req({ ...f2, data: { ...f2.data, key: { ...f2.data.key, id: "ID9999" } } }));
    expect(h.recognize).toHaveBeenCalledTimes(2);
    for (const f of [h.chat, h.transcribe]) expect(f).not.toHaveBeenCalled();
  });
  it("sem conteúdo útil (reação, apagada, grupo, status, texto vazio): 200 e nada gravado", async () => {
    for (const n of ["reacao", "apagada", "grupo", "status", "texto-vazio"]) expect((await call(req(fx(n)))).status).toBe(200);
    expect(msgs()).toHaveLength(0);
  });
  it("evento que não é messages.upsert nem connection.update (QR...): 200, ignorado, nada gravado; connection.update tem testes próprios (f44-conexao-gateway)", async () => {
    const res = await call(req({ event: "qrcode.updated", instance: "inst-a", data: {} }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ignored: true });
    expect((await call(req({ event: "qrcode.updated", instance: "inst-a", data: { qrcode: { base64: "SEGREDO" } } }))).status).toBe(200);
    expect(msgs()).toHaveLength(0);
  });
  it("a mesma mensagem duas vezes (mesmo id da Evolution): grava uma só", async () => {
    expect((await call(req(fx("texto")))).status).toBe(200);
    expect((await call(req(fx("texto")))).status).toBe(200);
    expect(msgs()).toHaveLength(1);
  });
  it("falha ao gravar não derruba a resposta e não registra texto, telefone nem segredo no log", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    h.findContact.mockRejectedValueOnce(new Error("boom"));
    expect((await call(req(fx("texto")))).status).toBe(200);
    const logged = JSON.stringify(err.mock.calls);
    expect(logged).toContain(CH_A);
    for (const s of [SECRET_A, "texto de exemplo", "5511900000001"]) expect(logged).not.toContain(s);
  });
});

describe("webhook do gateway: volume por instância (mede, não bloqueia)", () => {
  const fill = (channel: string, n: number) => {
    const list = h.tables.get("messages") ?? [];
    for (let i = 0; i < n; i++) list.push({ client_id: channel === CH_A ? A : B, channel_id: channel, external_id: `evolution:old-${channel}-${i}`, created_at: new Date().toISOString() });
    h.tables.set("messages", list);
  };
  it("acima de 30 por minuto a mensagem continua sendo aceita e gravada (200), e o aviso registra só o id do canal e a contagem", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    h.tables.set("messages", []); fill(CH_A, 30);
    expect((await call(req(fx("texto")))).status).toBe(200);
    expect(msgs()).toHaveLength(31);
    expect(msgs().some((m) => m.external_id === "evolution:ID0001")).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain(CH_A);
    for (const x of [SECRET_A, "texto de exemplo", "5511900000001"]) expect(logged).not.toContain(x);
  });
  it("abaixo do limite não há aviso; a contagem é por instância e ignora mensagens com mais de 1 minuto", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    h.tables.set("messages", []); fill(CH_A, 29);
    expect((await call(req(fx("texto")))).status).toBe(200);
    expect(warn).not.toHaveBeenCalled();
    fill(CH_B, 40);
    expect((await call(req(fx("texto-estendido")))).status).toBe(200);
    expect(warn).toHaveBeenCalledTimes(1); // só a partir de 30 da própria instância (29 + 1 gravada)
    for (const m of msgs()) m.created_at = new Date(Date.now() - 61_000).toISOString();
    warn.mockClear();
    expect((await call(req(fx("documento")))).status).toBe(200);
    expect(warn).not.toHaveBeenCalled();
  });
});
