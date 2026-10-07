// F44: connection.update e sincronização de estado (gateway_instances = verdade; channels = espelho). Banco em memória; fetch simulado; sem Evolution real, IA nem envio.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evolutionDriver } from "@/lib/gateway/evolution";
import { channelMirror, statusFromConfirmed } from "@/lib/gateway/connection";
import { encrypt } from "@/lib/secrets";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Row[]>(), pending: [] as Promise<unknown>[], failUpdate: null as string | null, user: true, perms: ["configuracoes"] as string[] }));
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => { h.pending.push(fn()); } }));
vi.mock("@/lib/gateway/ingest", () => ({ ingestGatewayEvent: vi.fn(async () => { throw new Error("mensagens não fazem parte desta fatia"); }) }));

function builder(table: string) {
  const rows = () => (h.tables.get(table) ?? h.tables.set(table, []).get(table)!);
  const st = { op: "select", payload: null as Row | null, filters: [] as ((r: Row) => boolean)[] };
  const run = () => {
    const hit = rows().filter((r) => st.filters.every((f) => f(r)));
    if (st.op === "update") { if (h.failUpdate === table) return { hit: [], error: { code: "XX000" } }; hit.forEach((r) => Object.assign(r, st.payload)); }
    return { hit, error: null };
  };
  const q: Record<string, unknown> = {
    select: () => q, update: (p: Row) => { st.op = "update"; st.payload = p; return q; },
    eq: (c: string, v: unknown) => { st.filters.push((r) => r[c] === v); return q; },
    neq: (c: string, v: unknown) => { st.filters.push((r) => r[c] !== v); return q; },
    maybeSingle: async () => { const { hit, error } = run(); return { data: hit[0] ?? null, error }; },
    then: (ok: (v: unknown) => unknown) => { const { hit, error } = run(); return Promise.resolve({ data: hit, error }).then(ok); },
  };
  return q;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder }) }));
// Sessão do usuário (rota do QR): enxerga só o canal da empresa A e tem a permissão "configuracoes".
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user ? { id: "u1" } : null } }) },
    from: (t: string) => ({ select: () => ({ eq: (_c: string, id: string) => ({ maybeSingle: async () => ({ data: (h.tables.get(t) ?? []).find((r) => r.id === id && r.client_id === A) ?? null }) }) }) }),
    rpc: async () => ({ data: h.perms }),
  }),
}));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CH_A = "11111111-1111-4111-8111-111111111111", CH_B = "22222222-2222-4222-8222-222222222222";
const SECRET_A = "segredo-da-empresa-a-com-bastante-texto", SECRET_B = "segredo-da-empresa-b-com-bastante-texto";
const TOKEN = "token-da-instancia-de-teste-0001", BASE = "http://gateway-privado.local:8080", QR = "iVBORw0KGgoAAAANSUhEUgAAAQ";
const inst = (c: string) => h.tables.get("gateway_instances")!.find((r) => r.channel_id === c)!;
const chan = (c: string) => h.tables.get("channels")!.find((r) => r.id === c)!;

function seed(instA: Row = {}, chA: Row = {}) {
  h.tables.clear(); h.failUpdate = null; h.user = true; h.perms = ["configuracoes"];
  h.tables.set("gateway_instances", [
    { id: "gi-a", client_id: A, channel_id: CH_A, driver: "evolution", instance_name: "inst-a", status: "desconectado", connected_at: null, ...instA },
    { id: "gi-b", client_id: B, channel_id: CH_B, driver: "evolution", instance_name: "inst-b", status: "desconectado", connected_at: null },
  ]);
  const ch = (id: string, client: string, extra: Row = {}) => ({ id, client_id: client, kind: "whatsapp_gateway", external_id: `gw-${id.slice(0, 4)}`, active: true, status: "desconectado", ...extra });
  h.tables.set("channels", [ch(CH_A, A, chA), ch(CH_B, B)]);
  const sec = (id: string, client: string, name: string, v: string) => ({ client_id: client, owner_kind: "channel", owner_id: id, name, value_enc: encrypt(v) });
  const creds = (i: string) => JSON.stringify({ baseUrl: BASE, instance: i, token: TOKEN });
  h.tables.set("secrets", [sec(CH_A, A, "webhook_secret", SECRET_A), sec(CH_B, B, "webhook_secret", SECRET_B), sec(CH_A, A, "bot_token", creds("inst-a")), sec(CH_B, B, "bot_token", creds("inst-b"))]);
}

let fetched: string[] = [];
let gateway: (url: string) => Response | null; // null = falha de rede
const logs = { err: vi.spyOn(console, "error"), warn: vi.spyOn(console, "warn"), log: vi.spyOn(console, "log") };
beforeEach(() => {
  seed(); fetched = []; gateway = () => Response.json({ instance: { instanceName: "inst-a", state: "open" } });
  Object.values(logs).forEach((s) => s.mockReset().mockImplementation(() => undefined));
  vi.stubGlobal("fetch", async (url: string) => { fetched.push(url); const r = gateway(url); if (!r) throw new Error("rede"); return r; });
});
afterEach(() => vi.unstubAllGlobals());

const evt = (state: string | undefined, instance = "inst-a", reason?: number) => ({ event: "connection.update", instance, data: { ...(state ? { state } : {}), ...(reason ? { statusReason: reason } : {}) }, apikey: "chave-do-evento-nao-pode-vazar" });
const req = (body: unknown, headers: Record<string, string> = { "x-naya-gateway-secret": SECRET_A }) =>
  new Request("http://localhost/api/webhooks/gateway", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
async function webhook(r: Request) {
  const { POST } = await import("@/app/api/webhooks/gateway/route");
  const res = await POST(r);
  await Promise.all(h.pending.splice(0));
  return res;
}
const stateOf = (s: string) => { gateway = () => Response.json({ instance: { instanceName: "inst-a", state: s } }); };
const allLogs = () => JSON.stringify([...logs.err.mock.calls, ...logs.warn.mock.calls, ...logs.log.mock.calls]);

describe("parser de connection.update", () => {
  const p = (data: unknown) => evolutionDriver.parseWebhook({ event: "connection.update", instance: "ensaio2", data });
  it.each([["open", "conectado"], ["connecting", "conectando"], ["close", "desconectado"], ["algo-novo", "desconhecido"]])("state %s vira %s", (raw, esperado) => {
    expect(p({ state: raw })).toEqual({ instance: "ensaio2", event: "connection", message: null, connection: { state: esperado, reason: null } });
  });
  it("close com statusReason 401 traz o motivo; ausente, nulo e lixo viram desconhecido", () => {
    expect(p({ state: "close", statusReason: 401 }).connection).toEqual({ state: "desconectado", reason: 401 });
    for (const d of [{}, null, "x", []]) expect(p(d).connection).toEqual({ state: "desconhecido", reason: null });
    expect(evolutionDriver.parseWebhook({ event: "CONNECTION_UPDATE", instance: "i", data: { state: "open" } }).event).toBe("connection");
  });
  it("fixture real de conexão", () => {
    expect(evolutionDriver.parseWebhook(JSON.parse(readFileSync(join(__dirname, "fixtures", "evolution", "conexao.json"), "utf8"))).connection).toEqual({ state: "conectado", reason: 200 });
  });
});

describe("mapeamento", () => {
  it("estado confirmado: só conectado e desconectado alteram; conectando e desconhecido não; erro nunca sai daqui", () => {
    expect([statusFromConfirmed("conectado"), statusFromConfirmed("desconectado"), statusFromConfirmed("conectando"), statusFromConfirmed("desconhecido")]).toEqual(["conectado", "desconectado", null, null]);
  });
  it("espelho do canal: só conectado libera o envio; aguardando_qr e desconectado ficam desconectado; erro fica erro", () => {
    expect(["conectado", "desconectado", "aguardando_qr", "erro"].map((s) => channelMirror(s as never))).toEqual(["conectado", "desconectado", "desconectado", "erro"]);
  });
});

describe("webhook: autenticação e empresa (nenhum caso altera estado)", () => {
  const untouched = () => { expect(inst(CH_A).status).toBe("desconectado"); expect(chan(CH_A).status).toBe("desconectado"); expect(inst(CH_B).status).toBe("desconectado"); expect(chan(CH_B).status).toBe("desconectado"); expect(fetched).toEqual([]); };
  it("sem segredo, segredo errado, segredo de outra empresa, instância desconhecida e instância de outra empresa: 401", async () => {
    expect((await webhook(req(evt("open"), {}))).status).toBe(401);
    expect((await webhook(req(evt("open"), { "x-naya-gateway-secret": "errado" }))).status).toBe(401);
    expect((await webhook(req(evt("open"), { "x-naya-gateway-secret": SECRET_B }))).status).toBe(401); // segredo da B na instância da A
    expect((await webhook(req(evt("open", "nao-existe")))).status).toBe(401);
    expect((await webhook(req(evt("open", "inst-b")))).status).toBe(401); // segredo da A na instância da B
    untouched();
  });
  it("canal inativo: 401 e nada muda", async () => {
    chan(CH_A).active = false;
    expect((await webhook(req(evt("open")))).status).toBe(401);
    untouched();
  });
  it("evento da empresa A não altera a empresa B", async () => {
    expect((await webhook(req(evt("open")))).status).toBe(200);
    expect(inst(CH_A).status).toBe("conectado"); expect(inst(CH_B).status).toBe("desconectado"); expect(chan(CH_B).status).toBe("desconectado");
  });
  it("credencial do canal apontando para OUTRA instância: não consulta, não altera", async () => {
    h.tables.get("secrets")!.find((s) => s.owner_id === CH_A && s.name === "bot_token")!.value_enc = encrypt(JSON.stringify({ baseUrl: BASE, instance: "inst-b", token: TOKEN }));
    await webhook(req(evt("open")));
    expect(fetched).toEqual([]); expect(inst(CH_A).status).toBe("desconectado"); expect(chan(CH_A).status).toBe("desconectado");
  });
});

describe("webhook: sincronização pelo estado CONFIRMADO", () => {
  it("open: consulta connectionState da própria instância e deixa instância e canal conectado (o envio passa a ser liberado)", async () => {
    expect((await webhook(req(evt("open")))).status).toBe(200);
    expect(fetched).toEqual([`${BASE}/instance/connectionState/inst-a`]);
    expect(inst(CH_A).status).toBe("conectado"); expect(inst(CH_A).connected_at).toBeTruthy(); expect(chan(CH_A).status).toBe("conectado");
  });
  it("close (e close com 401): desconectado nos dois; o envio volta a ser bloqueado", async () => {
    for (const reason of [undefined, 401]) {
      seed({ status: "conectado" }, { status: "conectado" });
      stateOf("close");
      await webhook(req(evt("close", "inst-a", reason)));
      expect(inst(CH_A).status).toBe("desconectado"); expect(chan(CH_A).status).toBe("desconectado");
    }
  });
  it("open repetido não mexe em connected_at", async () => {
    await webhook(req(evt("open")));
    const first = inst(CH_A).connected_at;
    await new Promise((r) => setTimeout(r, 5));
    await webhook(req(evt("open")));
    expect(inst(CH_A).connected_at).toBe(first);
  });
  it("corrige divergência antiga: instância conectada com canal desconectado volta a ficar coerente", async () => {
    seed({ status: "conectado", connected_at: "2026-10-06T00:00:00.000Z" }, { status: "desconectado" });
    await webhook(req(evt("open")));
    expect(chan(CH_A).status).toBe("conectado"); expect(inst(CH_A).connected_at).toBe("2026-10-06T00:00:00.000Z");
  });
  it("evento velho: close chega depois de open, mas o gateway confirma open → continua conectado", async () => {
    await webhook(req(evt("open")));
    await webhook(req(evt("close"))); // gateway ainda diz open
    expect(inst(CH_A).status).toBe("conectado"); expect(chan(CH_A).status).toBe("conectado");
  });
  it("o payload não decide: evento open, mas o gateway confirma close → desconectado", async () => {
    seed({ status: "conectado" }, { status: "conectado" }); stateOf("close");
    await webhook(req(evt("open")));
    expect(inst(CH_A).status).toBe("desconectado"); expect(chan(CH_A).status).toBe("desconectado");
  });
  it("falha na consulta (rede, HTTP 500, corpo inválido): nada muda e o erro é seguro", async () => {
    seed({ status: "conectado" }, { status: "conectado" });
    for (const g of [() => null, () => new Response("{}", { status: 500 }), () => new Response("não é json", { status: 200 })]) {
      gateway = g; expect((await webhook(req(evt("close")))).status).toBe(200);
      expect(inst(CH_A).status).toBe("conectado"); expect(chan(CH_A).status).toBe("conectado");
    }
    expect(logs.err).toHaveBeenCalled();
  });
  it("connecting, estado ausente ou desconhecido: não consulta e não altera", async () => {
    seed({ status: "aguardando_qr" }, { status: "desconectado" });
    for (const s of ["connecting", undefined, "refused"]) await webhook(req(evt(s)));
    expect(fetched).toEqual([]); expect(inst(CH_A).status).toBe("aguardando_qr"); expect(chan(CH_A).status).toBe("desconectado");
  });
  it("confirmado connecting ou desconhecido: não altera; erro nunca é gravado por connection.update", async () => {
    seed({ status: "erro" }, { status: "erro" }); stateOf("connecting");
    await webhook(req(evt("close")));
    expect(inst(CH_A).status).toBe("erro"); expect(chan(CH_A).status).toBe("erro");
    stateOf("qualquer-coisa"); await webhook(req(evt("open")));
    expect(inst(CH_A).status).toBe("erro");
  });
  it("falha ao gravar: erro seguro, sem corpo, segredo, token, endereço nem chave", async () => {
    h.failUpdate = "gateway_instances";
    await webhook(req(evt("open")));
    expect(logs.err).toHaveBeenCalled();
    h.failUpdate = null;
    await webhook(req(evt("open")));
    const all = allLogs();
    for (const s of [SECRET_A, TOKEN, "gateway-privado", "chave-do-evento-nao-pode-vazar", QR]) expect(all).not.toContain(s);
  });
});

// Gateway simulado por rota: connectionState e connect respondem separados, e cada chamada fica registrada.
const stateRes = (s: string) => Response.json({ instance: { instanceName: "inst-a", state: s } });
function gw(state: string | (() => Response | null), connect: () => Response | null = () => Response.json({ base64: `data:image/png;base64,${QR}AAAAAAAAAAAAAAAA`, count: 3 })) {
  gateway = (url) => (url.includes("/instance/connectionState/") ? (typeof state === "string" ? stateRes(state) : state()) : url.includes("/instance/connect/") ? connect() : null);
}
const connects = () => fetched.filter((u) => u.includes("/instance/connect/")).length;
const states = () => fetched.filter((u) => u.includes("/instance/connectionState/")).length;
const call = async (route: "qr" | "status", ch = CH_A) => {
  const { GET } = route === "qr" ? await import("@/app/api/gateway/[channelId]/qr/route") : await import("@/app/api/gateway/[channelId]/status/route");
  return GET(new Request("http://localhost/x"), { params: Promise.resolve({ channelId: ch }) });
};
const qr = (ch = CH_A) => call("qr", ch), status = (ch = CH_A) => call("status", ch);
const noStore = (r: Response) => { expect(r.headers.get("cache-control")).toBe("no-store, max-age=0"); expect(r.headers.get("pragma")).toBe("no-cache"); };

describe("rota /status: só consulta, nunca gera QR", () => {
  beforeEach(async () => { (await import("@/lib/gateway/channel-access")).resetQrRateLimit(); });
  it("conectado: sincroniza instância e canal; usa connectionState e NÃO chama connect", async () => {
    gw("open");
    const res = await status();
    expect(res.status).toBe(200); noStore(res);
    expect(await res.json()).toEqual({ status: "conectado" });
    expect(inst(CH_A).status).toBe("conectado"); expect(chan(CH_A).status).toBe("conectado");
    expect(states()).toBe(1); expect(connects()).toBe(0);
  });
  it("desconectado (close): grava desconectado nos dois, sem connect", async () => {
    seed({ status: "conectado" }, { status: "conectado" });
    gw("close");
    expect(await (await status()).json()).toEqual({ status: "desconectado" });
    expect(inst(CH_A).status).toBe("desconectado"); expect(chan(CH_A).status).toBe("desconectado");
    expect(connects()).toBe(0);
  });
  it("conectando: responde aguardando_qr sem alterar o banco e sem connect", async () => {
    seed({ status: "conectado" }, { status: "conectado" });
    gw("connecting");
    expect(await (await status()).json()).toEqual({ status: "aguardando_qr" });
    expect(inst(CH_A).status).toBe("conectado"); expect(chan(CH_A).status).toBe("conectado");
    expect(connects()).toBe(0);
  });
  it("estado desconhecido: devolve o gravado, sem alterar nada e sem connect", async () => {
    seed({ status: "aguardando_qr" });
    gw("refused");
    expect(await (await status()).json()).toEqual({ status: "aguardando_qr" });
    expect(connects()).toBe(0);
  });
  it("erro do gateway: 502 com no-store, instância e canal em erro, sem vazar token, endereço nem corpo", async () => {
    gw(() => new Response(`boom ${TOKEN} ${BASE}`, { status: 500 }));
    const res = await status();
    expect(res.status).toBe(502); noStore(res);
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain(TOKEN); expect(text).not.toContain("gateway-privado");
    expect(inst(CH_A).status).toBe("erro"); expect(chan(CH_A).status).toBe("erro");
    expect(connects()).toBe(0);
  });
  it("sem login 401; canal de outra empresa e canal inexistente 404 (nada chega ao gateway); id inválido 404", async () => {
    h.user = false; expect((await status()).status).toBe(401);
    h.user = true;
    expect((await status(CH_B)).status).toBe(404);
    expect((await status("33333333-3333-4333-8333-333333333333")).status).toBe(404);
    expect((await status("nao-e-uuid")).status).toBe(404);
    expect(fetched).toHaveLength(0); expect(inst(CH_B).status).toBe("desconectado");
  });
  it("sem a permissão configuracoes: 403 e nada chega ao gateway", async () => {
    h.perms = ["conversas"]; gw("open");
    const res = await status();
    expect(res.status).toBe(403); noStore(res);
    expect(fetched).toHaveLength(0);
  });
  it("permissão * basta; canal que não é de gateway: 404; instância ou credencial ausente: 404/409", async () => {
    h.perms = ["*"]; gw("open");
    expect((await status()).status).toBe(200);
    chan(CH_A).kind = "telegram"; expect((await status()).status).toBe(404); chan(CH_A).kind = "whatsapp_gateway";
    h.tables.set("secrets", h.tables.get("secrets")!.filter((r) => r.name !== "bot_token")); expect((await status()).status).toBe(409);
    h.tables.set("gateway_instances", []); expect((await status()).status).toBe(404);
  });
});

describe("rota /qr: connect só quando necessário", () => {
  beforeEach(async () => { (await import("@/lib/gateway/channel-access")).resetQrRateLimit(); });
  it("já conectado: sincroniza e NÃO pede QR (connect não é chamado); repetir não mexe em connected_at", async () => {
    gw("open");
    const res = await qr();
    expect(await res.json()).toEqual({ status: "conectado" }); noStore(res);
    expect(inst(CH_A).status).toBe("conectado"); expect(chan(CH_A).status).toBe("conectado");
    expect(connects()).toBe(0);
    const first = inst(CH_A).connected_at;
    await new Promise((r) => setTimeout(r, 5));
    await qr();
    expect(inst(CH_A).connected_at).toBe(first); expect(connects()).toBe(0);
  });
  it("aguardando QR: devolve o QR e o count; instância aguardando_qr, canal desconectado (nunca libera o envio); o QR só vai na resposta", async () => {
    seed({ status: "conectado" }, { status: "conectado" });
    gw("connecting");
    const res = await qr();
    noStore(res);
    const body = await res.json();
    expect(body).toEqual({ status: "aguardando_qr", qr: `data:image/png;base64,${QR}AAAAAAAAAAAAAAAA`, count: 3 });
    expect(inst(CH_A).status).toBe("aguardando_qr"); expect(chan(CH_A).status).toBe("desconectado");
    expect(connects()).toBe(1);
    expect(JSON.stringify([...h.tables.values()])).not.toContain(QR); expect(allLogs()).not.toContain(QR);
  });
  it("sem count na resposta do gateway: a resposta não traz count", async () => {
    gw("close", () => Response.json({ base64: `data:image/png;base64,${QR}AAAAAAAAAAAAAAAA` }));
    const body = await (await qr()).json();
    expect(body.status).toBe("aguardando_qr"); expect("count" in body).toBe(false);
  });
  it("o gateway diz conectado no connect (corrida): conectado, sem QR", async () => {
    gw("connecting", () => stateRes("open"));
    expect(await (await qr()).json()).toEqual({ status: "conectado" });
    expect(inst(CH_A).status).toBe("conectado"); expect(chan(CH_A).status).toBe("conectado");
  });
  it("erro do gateway no estado ou no connect (inclusive 200 com error:true): 502, instância e canal em erro, sem QR, token nem endereço", async () => {
    for (const [state, connect] of [[() => null, undefined], ["close", () => new Response("x", { status: 500 })], ["close", () => Response.json({ error: true, message: `${TOKEN} ${BASE}` })]] as const) {
      seed(); fetched = []; (await import("@/lib/gateway/channel-access")).resetQrRateLimit();
      gw(state as never, connect as never);
      const res = await qr();
      expect(res.status).toBe(502); noStore(res);
      const text = JSON.stringify(await res.json());
      for (const s of [TOKEN, "gateway-privado", QR]) expect(text).not.toContain(s);
      expect(inst(CH_A).status).toBe("erro"); expect(chan(CH_A).status).toBe("erro"); expect(chan(CH_B).status).toBe("desconectado");
    }
    expect(allLogs()).not.toContain(QR);
  });
  it("limite: segundo pedido de QR em seguida dá 429 com Retry-After e no-store, sem novo connect; o estado conectado não conta", async () => {
    gw("close");
    expect((await qr()).status).toBe(200);
    const res = await qr();
    expect(res.status).toBe(429); noStore(res); expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(connects()).toBe(1);
    gw("open");
    expect((await qr()).status).toBe(200);
  });
  it("sem login 401; empresa alheia, inexistente e id inválido 404; sem permissão 403; nada chega ao gateway", async () => {
    gw("close");
    h.user = false; expect((await qr()).status).toBe(401); h.user = true;
    expect((await qr(CH_B)).status).toBe(404);
    expect((await qr("33333333-3333-4333-8333-333333333333")).status).toBe(404);
    expect((await qr("nao-e-uuid")).status).toBe(404);
    h.perms = ["agenda"]; expect((await qr()).status).toBe(403);
    expect(fetched).toHaveLength(0); expect(inst(CH_B).status).toBe("desconectado");
  });
});
