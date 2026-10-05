import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TEST = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CH = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"; // canal da empresa de teste
const CH_OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"; // canal parecido, de OUTRA empresa
const CH_OFF = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"; // canal de teste desconectado
const CH_NOMARK = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"; // gateway da empresa de teste, mas SEM a marca de ensaio
const SECRET = "segredo-de-teste-com-mais-de-24-caracteres";

const h = vi.hoisted(() => ({ pending: [] as Promise<unknown>[], handle: vi.fn(async () => "ok"), auth: vi.fn(async () => ({ token: "{}", account: "ensaio-ensaio1" })) }));
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => { h.pending.push(fn()); } }));
vi.mock("@/lib/core", () => ({ channelAuth: h.auth, handleInbound: h.handle }));

const row = (id: string, client: string, extra: Record<string, unknown> = {}) => ({
  id, client_id: client, kind: "whatsapp_gateway", status: "conectado", active: true, external_id: `ensaio-${id.slice(0, 4)}`,
  settings: { f44_ensaio: true, f44_instance: "ensaio1" }, ...extra,
});
const ROWS = [row(CH, TEST), row(CH_OTHER, OTHER), row(CH_OFF, TEST, { status: "desconectado" }), row(CH_NOMARK, TEST, { settings: {} })];
const queries: Record<string, unknown>[] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const f: Record<string, unknown> = {};
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => { f[c] = v; return q; },
        maybeSingle: async () => { queries.push({ ...f }); return { data: ROWS.find((r) => Object.entries(f).every(([k, v]) => (r as Record<string, unknown>)[k] === v)) ?? null }; },
      };
      return q;
    },
  }),
}));

const fx = (n: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "evolution", `${n}.json`), "utf8"));
const ctx = (id: string) => ({ params: Promise.resolve({ channelId: id }) });
const req = (body: unknown, headers: Record<string, string> = { "x-naya-test": SECRET }) =>
  new Request("http://localhost/api/webhooks/gateway-ensaio/x", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

async function call(r: Request, id = CH) {
  const { POST } = await import("@/app/api/webhooks/gateway-ensaio/[channelId]/route");
  const res = await POST(r, ctx(id));
  await Promise.all(h.pending.splice(0));
  return res;
}
function env(over: Record<string, string | undefined> = {}) {
  const e = { F44_ENSAIO: "1", VERCEL_ENV: "development", F44_ENSAIO_CLIENT_ID: TEST, F44_ENSAIO_SECRET: SECRET, ...over };
  for (const [k, v] of Object.entries(e)) vi.stubEnv(k, v ?? "");
}

beforeEach(() => { h.handle.mockClear(); h.auth.mockClear(); queries.length = 0; env(); });
afterEach(() => vi.unstubAllEnvs());

describe("rota de ensaio: indisponível fora das condições", () => {
  it("produção e preview: 404 mesmo com todas as variáveis e o segredo certo, sem consultar o banco", async () => {
    env({ VERCEL_ENV: "production" });
    expect((await call(req(fx("texto")))).status).toBe(404);
    env({ VERCEL_ENV: "preview" });
    expect((await call(req(fx("texto")))).status).toBe(404);
    expect(queries).toHaveLength(0);
    expect(h.handle).not.toHaveBeenCalled();
  });
  it("sem F44_ENSAIO=1 ou sem a empresa de teste configurada: 404", async () => {
    env({ F44_ENSAIO: "0" });
    expect((await call(req(fx("texto")))).status).toBe(404);
    env({ F44_ENSAIO_CLIENT_ID: "" });
    expect((await call(req(fx("texto")))).status).toBe(404);
    expect(h.handle).not.toHaveBeenCalled();
  });
  it("channelId que não é uuid: 404", async () => {
    expect((await call(req(fx("texto")), "../etc/passwd")).status).toBe(404);
  });
});

describe("rota de ensaio: segredo e canal", () => {
  it("sem cabeçalho ou com segredo errado: 401, nada gravado, banco nem consultado", async () => {
    expect((await call(req(fx("texto"), {}))).status).toBe(401);
    expect((await call(req(fx("texto"), { "x-naya-test": `${SECRET}x` }))).status).toBe(401);
    expect((await call(req(fx("texto"), { "x-naya-test": "curto" }))).status).toBe(401);
    expect(queries).toHaveLength(0);
    expect(h.handle).not.toHaveBeenCalled();
  });
  it("canal desconhecido, de OUTRA empresa ou desconectado: 404 e nada processado", async () => {
    expect((await call(req(fx("texto")), "dddddddd-dddd-4ddd-8ddd-dddddddddddd")).status).toBe(404);
    expect((await call(req(fx("texto")), CH_OTHER)).status).toBe(404);
    expect((await call(req(fx("texto")), CH_OFF)).status).toBe(404);
    expect(h.handle).not.toHaveBeenCalled();
  });
  it("canal sem a marca de ensaio (settings.f44_ensaio): 404 e nada processado", async () => {
    expect((await call(req(fx("texto")), CH_NOMARK)).status).toBe(404);
    expect(h.handle).not.toHaveBeenCalled();
  });
  it("a busca do canal sempre filtra pela empresa de teste e pelo tipo do canal", async () => {
    await call(req(fx("texto")));
    expect(queries[0]).toMatchObject({ id: CH, client_id: TEST, kind: "whatsapp_gateway" });
  });
  it("corpo inválido: 400; corpo grande demais: 413", async () => {
    expect((await call(req("{não é json"))).status).toBe(400);
    expect((await call(req(fx("texto"), { "x-naya-test": SECRET, "content-length": "5000000" }))).status).toBe(413);
  });
});

describe("rota de ensaio: entrega ao núcleo", () => {
  it("mensagem de qualquer telefone: 200 e handleInbound com o canal DO BANCO (client_id da linha, nunca do payload)", async () => {
    const body = fx("texto");
    body.client_id = OTHER; body.data.client_id = OTHER; body.data.key.clientId = OTHER;
    const res = await call(new Request("http://localhost/x", { method: "POST", headers: { "x-naya-test": SECRET, "x-client-id": OTHER }, body: JSON.stringify(body) }));
    expect(res.status).toBe(200);
    expect(h.handle).toHaveBeenCalledTimes(1);
    const [channel, adapter, auth, msg] = h.handle.mock.calls[0] as unknown as [Record<string, unknown>, { kind: string }, unknown, { externalId: string; from: { id: string } }];
    expect(channel.client_id).toBe(TEST);
    expect(channel.id).toBe(CH);
    expect(adapter.kind).toBe("whatsapp_gateway");
    expect(auth).toEqual({ token: "{}", account: "ensaio-ensaio1" });
    expect(msg).toMatchObject({ externalId: "evolution:ID0001", from: { id: "5511900000001" } });
  });
  it("sem credencial do canal: não chama o núcleo, mantém o 200 e avisa no log só com o id do canal (sem texto, telefone, token nem endereço)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    h.auth.mockResolvedValueOnce(null as never);
    expect((await call(req(fx("texto")))).status).toBe(200);
    expect(h.handle).not.toHaveBeenCalled();
    expect(spy.mock.calls).toEqual([["gateway-ensaio: canal sem credencial", CH]]);
    spy.mockRestore();
  });
  it("@lid sem telefone chega ao núcleo com a identidade @lid e telefone nulo (nenhum número inventado)", async () => {
    expect((await call(req(fx("lid-sem-telefone")))).status).toBe(200);
    const msg = (h.handle.mock.calls[0] as unknown as [unknown, unknown, unknown, { from: { id: string; phone: string | null }; chatId: string }])[3];
    expect(msg.from).toMatchObject({ id: "100000000000003@lid", phone: null });
    expect(msg.chatId).toBe("100000000000003@lid");
  });
  it("conexão, grupo, status, eco do que enviamos e reação: 200 sem chamar o núcleo", async () => {
    for (const n of ["conexao", "grupo", "status", "enviada-por-nos", "reacao"]) expect((await call(req(fx(n)))).status).toBe(200);
    expect(h.handle).not.toHaveBeenCalled();
  });
  it("instância de outro canal no payload: descartada", async () => {
    const b = fx("texto");
    b.instance = "outra-instancia";
    expect((await call(req(b))).status).toBe(200);
    expect(h.handle).not.toHaveBeenCalled();
  });
  it("falha do núcleo não vira erro para a Evolution nem vaza o texto da mensagem no log", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    h.handle.mockRejectedValueOnce(new Error("falhou"));
    expect((await call(req(fx("texto")))).status).toBe(200);
    expect(JSON.stringify(spy.mock.calls)).not.toContain("texto de exemplo");
    spy.mockRestore();
  });
  it("a mesma entrega repetida chega ao núcleo com o mesmo id externo (a deduplicação é do núcleo, pelo índice único)", async () => {
    await call(req(fx("texto")));
    await call(req(fx("texto")));
    const ids = h.handle.mock.calls.map((c) => (c as unknown as [unknown, unknown, unknown, { externalId: string }])[3].externalId);
    expect(ids).toEqual(["evolution:ID0001", "evolution:ID0001"]);
  });
});
