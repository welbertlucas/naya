// F44: conectar o WhatsApp com CÓDIGO de pareamento (número de telefone), sem QR. Driver com fetch simulado, rota com banco em memória e fluxo do navegador
// com relógio falso: nenhuma Evolution real, nenhuma rede, nenhum envio. O código é uma senha de login como o QR: nunca em banco, log nem storage.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evolutionDriver } from "@/lib/gateway/evolution";
import { createConnectFlow, MSG_CODE, STATUS_INTERVAL_MS, type FlowView } from "@/lib/gateway/connect-flow";
import type { ConnectResult } from "@/lib/gateway/connect";
import { encrypt } from "@/lib/secrets";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Row[]>(), user: true, perms: ["configuracoes"] as string[] }));

function builder(table: string) {
  const rows = () => (h.tables.get(table) ?? h.tables.set(table, []).get(table)!);
  const st = { op: "select", payload: null as Row | null, filters: [] as ((r: Row) => boolean)[] };
  const run = () => {
    const hit = rows().filter((r) => st.filters.every((f) => f(r)));
    if (st.op === "update") hit.forEach((r) => Object.assign(r, st.payload));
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
// Sessão do usuário: enxerga só o canal da empresa A.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user ? { id: "u1" } : null } }) },
    from: (t: string) => ({ select: () => ({ eq: (_c: string, id: string) => ({ maybeSingle: async () => ({ data: (h.tables.get(t) ?? []).find((r) => r.id === id && r.client_id === A) ?? null }) }) }) }),
    rpc: async () => ({ data: h.perms }),
  }),
}));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CH_A = "11111111-1111-4111-8111-111111111111", CH_B = "22222222-2222-4222-8222-222222222222";
const TOKEN = "token-da-instancia-de-teste-0001", BASE = "http://gateway-privado.local:8080";
const CODE = "WZYX7K2Q", CODE2 = "ABCD1234", PHONE = "5561999990000";
const ACCESS = { baseUrl: BASE, instance: "inst-a", token: TOKEN };
const inst = (c: string) => h.tables.get("gateway_instances")!.find((r) => r.channel_id === c)!;

function seed() {
  h.tables.clear(); h.user = true; h.perms = ["configuracoes"];
  h.tables.set("gateway_instances", [
    { id: "gi-a", client_id: A, channel_id: CH_A, driver: "evolution", instance_name: "inst-a", status: "desconectado", connected_at: null },
    { id: "gi-b", client_id: B, channel_id: CH_B, driver: "evolution", instance_name: "inst-b", status: "desconectado", connected_at: null },
  ]);
  const ch = (id: string, client: string) => ({ id, client_id: client, kind: "whatsapp_gateway", active: true, status: "desconectado" });
  h.tables.set("channels", [ch(CH_A, A), ch(CH_B, B)]);
  const creds = (i: string) => JSON.stringify({ baseUrl: BASE, instance: i, token: TOKEN });
  const sec = (id: string, client: string, name: string, v: string) => ({ client_id: client, owner_kind: "channel", owner_id: id, name, value_enc: encrypt(v) });
  h.tables.set("secrets", [sec(CH_A, A, "bot_token", creds("inst-a")), sec(CH_B, B, "bot_token", creds("inst-b")), sec(CH_A, A, "webhook_secret", "segredo-a-com-bastante-texto-0001"), sec(CH_B, B, "webhook_secret", "segredo-b-com-bastante-texto-0001")]);
}

// Gateway simulado: estado (lista: um por consulta, o último se repete), connect (lista idem) e logout. Cada chamada fica registrada.
let calls: string[] = [];
function gateway(o: { states: string[]; connects?: unknown[]; logoutStatus?: number }) {
  const states = [...o.states], connects = [...(o.connects ?? [])];
  const next = <T,>(l: T[]) => (l.length > 1 ? l.shift()! : l[0]);
  return (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url.replace(BASE, "")}`);
    if (url.includes("/instance/connectionState/")) return Response.json({ instance: { instanceName: "inst-a", state: next(states) } });
    if (url.includes("/instance/logout/")) return new Response("{}", { status: o.logoutStatus ?? 200 });
    if (url.includes("/instance/connect/")) return Response.json(next(connects) ?? {});
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;
}
const noWait = async () => undefined;
const withNumber = () => calls.filter((c) => c.includes("/instance/connect/") && c.includes("?number=")).length;

describe("driver: código de pareamento (Evolution 2.3.7)", () => {
  beforeEach(() => { calls = []; });

  it("desconectado: pede o código com o número e devolve o código normalizado (8 letras e números, maiúsculas)", async () => {
    const r = await evolutionDriver.pairingCode(ACCESS, PHONE, gateway({ states: ["close"], connects: [{ pairingCode: "wzyx-7k2q", code: "2@x", base64: "data:image/png;base64,AAAA", count: 1 }] }), noWait);
    expect(r).toEqual({ ok: true, data: { status: "waiting_code", code: CODE } });
    expect(calls).toEqual(["GET /instance/connectionState/inst-a", `GET /instance/connect/inst-a?number=${PHONE}`]);
  });

  it("formato aninhado (qrcode.pairingCode) também vale", async () => {
    const r = await evolutionDriver.pairingCode(ACCESS, PHONE, gateway({ states: ["close"], connects: [{ instance: { state: "connecting" }, qrcode: { pairingCode: CODE2 } }] }), noWait);
    expect(r).toEqual({ ok: true, data: { status: "waiting_code", code: CODE2 } });
  });

  it("QR em andamento (connecting): encerra esse pareamento (logout) antes, porque a Evolution ignora o número nesse estado", async () => {
    const r = await evolutionDriver.pairingCode(ACCESS, PHONE, gateway({ states: ["connecting", "close"], connects: [{ pairingCode: CODE }] }), noWait);
    expect(r).toEqual({ ok: true, data: { status: "waiting_code", code: CODE } });
    expect(calls).toEqual(["GET /instance/connectionState/inst-a", "DELETE /instance/logout/inst-a", "GET /instance/connectionState/inst-a", `GET /instance/connect/inst-a?number=${PHONE}`]);
  });

  it("QR em andamento que não encerra: erro amigável, sem pedir código e sem tentar de novo sozinho", async () => {
    const r = await evolutionDriver.pairingCode(ACCESS, PHONE, gateway({ states: ["connecting"], logoutStatus: 400 }), noWait);
    expect(r.ok).toBe(false);
    expect(withNumber()).toBe(0);
    expect(calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(1);
  });

  it("o código chega depois do primeiro QR: lê de novo (sem número), no máximo 3 vezes", async () => {
    const wait = vi.fn(noWait);
    const ok = await evolutionDriver.pairingCode(ACCESS, PHONE, gateway({ states: ["close"], connects: [{ pairingCode: null }, { pairingCode: null }, { pairingCode: CODE }] }), wait);
    expect(ok).toEqual({ ok: true, data: { status: "waiting_code", code: CODE } });
    expect(withNumber()).toBe(1);
    calls = []; wait.mockClear();
    const never = await evolutionDriver.pairingCode(ACCESS, PHONE, gateway({ states: ["close"], connects: [{ pairingCode: null }] }), wait);
    expect(never.ok).toBe(false);
    expect(wait).toHaveBeenCalledTimes(3);
    expect(calls.filter((c) => c.includes("/instance/connect/"))).toHaveLength(4);
    expect(withNumber()).toBe(1);
  });

  it("já conectado: conectado, sem pedir código", async () => {
    expect(await evolutionDriver.pairingCode(ACCESS, PHONE, gateway({ states: ["open"] }), noWait)).toEqual({ ok: true, data: { status: "connected" } });
    expect(calls).toEqual(["GET /instance/connectionState/inst-a"]);
  });

  it("sem número: só lê o código atual de um pareamento em andamento; sem pareamento, erro (nunca começa um)", async () => {
    expect(await evolutionDriver.pairingCode(ACCESS, null, gateway({ states: ["connecting"], connects: [{ pairingCode: CODE2 }] }), noWait)).toEqual({ ok: true, data: { status: "waiting_code", code: CODE2 } });
    expect(withNumber()).toBe(0);
    calls = [];
    expect((await evolutionDriver.pairingCode(ACCESS, null, gateway({ states: ["close"] }), noWait)).ok).toBe(false);
    expect(calls).toEqual(["GET /instance/connectionState/inst-a"]);
  });

  it("número inválido ou credencial inválida: nada chega ao gateway; código fora do formato é ignorado; erro do gateway não vaza o corpo", async () => {
    for (const p of ["123", "abc", "5561999990000000000"]) expect((await evolutionDriver.pairingCode(ACCESS, p, gateway({ states: ["close"] }), noWait)).ok).toBe(false);
    expect((await evolutionDriver.pairingCode({ ...ACCESS, token: "curto" }, PHONE, gateway({ states: ["close"] }), noWait)).ok).toBe(false);
    expect(calls).toHaveLength(0);
    const odd = await evolutionDriver.pairingCode(ACCESS, PHONE, gateway({ states: ["close"], connects: [{ pairingCode: "ABC" }] }), noWait);
    expect(odd.ok).toBe(false);
    const refused = await evolutionDriver.pairingCode(ACCESS, PHONE, gateway({ states: ["close"], connects: [{ error: true, message: `${TOKEN} ${BASE}` }] }), noWait);
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(refused)).not.toContain(TOKEN);
  });
});

describe("número digitado na tela", () => {
  it("aceita com ou sem DDI, com máscara; recusa curto, longo e lixo", async () => {
    const { normalizePhone } = await import("@/lib/gateway/channel-access");
    expect(normalizePhone("(61) 99999-0000")).toBe(PHONE);
    expect(normalizePhone("61 3333-4444")).toBe("556133334444");
    expect(normalizePhone("+55 61 99999-0000")).toBe(PHONE);
    for (const bad of ["", "9999-0000", "1".repeat(16), 5561999990000, null, "x".repeat(41)]) expect(normalizePhone(bad)).toBeNull();
  });
});

describe("rota /codigo", () => {
  const logs = { err: vi.spyOn(console, "error"), warn: vi.spyOn(console, "warn"), log: vi.spyOn(console, "log") };
  let gw: typeof fetch;
  beforeEach(async () => {
    seed(); calls = [];
    gw = gateway({ states: ["close"], connects: [{ pairingCode: CODE }] });
    vi.stubGlobal("fetch", (u: string, i?: RequestInit) => gw(u, i));
    Object.values(logs).forEach((s) => s.mockReset().mockImplementation(() => undefined));
    (await import("@/lib/gateway/channel-access")).resetPairingRateLimit();
  });
  afterEach(() => vi.unstubAllGlobals());
  const post = async (body: unknown, ch = CH_A) => {
    const { POST } = await import("@/app/api/gateway/[channelId]/codigo/route");
    return POST(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ channelId: ch }) });
  };
  const noStore = (r: Response) => expect(r.headers.get("cache-control")).toBe("no-store, max-age=0");

  it("começar: devolve o código com no-store; instância aguardando; o código e o número não vão a banco nem a log", async () => {
    const res = await post({ phone: "(61) 99999-0000" });
    noStore(res);
    expect(await res.json()).toEqual({ status: "aguardando_codigo", code: CODE });
    expect(inst(CH_A).status).toBe("aguardando_qr");
    expect(calls).toContain(`GET /instance/connect/inst-a?number=${PHONE}`);
    const everything = JSON.stringify([...h.tables.values()]) + JSON.stringify([...logs.err.mock.calls, ...logs.warn.mock.calls, ...logs.log.mock.calls]);
    for (const s of [CODE, PHONE]) expect(everything).not.toContain(s);
  });

  it("número inválido: 400 e nada chega ao gateway", async () => {
    const res = await post({ phone: "123" });
    expect(res.status).toBe(400); noStore(res);
    expect(calls).toHaveLength(0);
  });

  it("começar de novo antes de 1 minuto: 429 com Retry-After, sem novo pedido ao gateway; ler o código atual tem limite próprio", async () => {
    expect((await post({ phone: PHONE })).status).toBe(200);
    const before = calls.length;
    const again = await post({ phone: PHONE });
    expect(again.status).toBe(429); expect(Number(again.headers.get("retry-after"))).toBeGreaterThan(50);
    expect(calls.length).toBe(before);
    gw = gateway({ states: ["connecting"], connects: [{ pairingCode: CODE2 }] });
    expect(await (await post({})).json()).toEqual({ status: "aguardando_codigo", code: CODE2 });
    expect((await post({})).status).toBe(429);
  });

  it("ler sem pareamento em andamento: sem_codigo, sem marcar erro; conectado: grava conectado", async () => {
    expect(await (await post({})).json()).toEqual({ status: "sem_codigo" });
    expect(inst(CH_A).status).toBe("desconectado");
    (await import("@/lib/gateway/channel-access")).resetPairingRateLimit();
    gw = gateway({ states: ["open"] });
    expect(await (await post({})).json()).toEqual({ status: "conectado" });
    expect(inst(CH_A).status).toBe("conectado");
  });

  it("falha do gateway ao começar: 502 com mensagem fixa, sem token nem endereço", async () => {
    gw = gateway({ states: ["close"], connects: [{ error: true, message: `${TOKEN} ${BASE}` }] });
    const res = await post({ phone: PHONE });
    expect(res.status).toBe(502);
    const text = JSON.stringify(await res.json());
    for (const s of [TOKEN, "gateway-privado"]) expect(text).not.toContain(s);
  });

  it("isolamento: canal de outra empresa e inexistente 404, sem login 401, sem permissão 403; nada chega ao gateway e a empresa B não muda", async () => {
    expect((await post({ phone: PHONE }, CH_B)).status).toBe(404);
    expect((await post({ phone: PHONE }, "33333333-3333-4333-8333-333333333333")).status).toBe(404);
    expect((await post({ phone: PHONE }, "nao-e-uuid")).status).toBe(404);
    h.user = false; expect((await post({ phone: PHONE })).status).toBe(401); h.user = true;
    h.perms = ["agenda"]; expect((await post({ phone: PHONE })).status).toBe(403);
    expect(calls).toHaveLength(0);
    expect(inst(CH_B).status).toBe("desconectado");
  });
});

describe("fluxo do navegador: conectar com número", () => {
  const CHF = "11111111-1111-4111-8111-111111111111";
  const OK: ConnectResult = { ok: true, channelId: CHF, instanceName: `naya-${CHF}`, status: "desconectado", instanceCreated: true, webhookConfigured: true };
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
  type Reply = { status: number; body: unknown };
  function setup(codigo: Reply[]) {
    let now = 0, id = 0;
    const timers = new Map<number, { at: number; fn: () => void }>();
    const views: FlowView[] = [], sent: { url: string; body: string | null }[] = [];
    const script = [...codigo];
    const onConnected = vi.fn();
    const fetchFake = (async (url: string, init?: RequestInit) => {
      sent.push({ url, body: (init?.body as string) ?? null });
      if (url.endsWith("/qr")) return Response.json({ status: "aguardando_qr", qr: "data:image/png;base64,QR-AAAAAAAAAAAAAAAAAAAA", count: 1 });
      if (url.endsWith("/status")) return Response.json({ status: "aguardando_qr" });
      const r = (script.length > 1 ? script.shift() : script[0])!;
      return new Response(JSON.stringify(r.body), { status: r.status });
    }) as unknown as typeof fetch;
    const flow = createConnectFlow({
      connect: async () => OK, fetch: fetchFake,
      setTimeout: (fn, ms) => { const n = ++id; timers.set(n, { at: now + ms, fn }); return n; },
      clearTimeout: (t) => { timers.delete(t as number); },
      isVisible: () => true, onVisibilityChange: () => () => undefined,
      onChange: (v) => views.push(v), onConnected,
    });
    return {
      flow, views, sent, onConnected, timers,
      last: () => views[views.length - 1],
      codigoCalls: () => sent.filter((s) => s.url.endsWith("/codigo")),
      async advance(ms: number) {
        const end = now + ms;
        for (;;) {
          const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
          if (!next) break;
          timers.delete(next[0]); now = next[1].at; next[1].fn(); await flush();
        }
        now = end;
      },
    };
  }

  it("QR -> pedir número (para o QR, nada enviado) -> código; depois só lê o código atual, sem número, e o código novo substitui o antigo", async () => {
    const t = setup([{ status: 200, body: { status: "aguardando_codigo", code: CODE } }, { status: 200, body: { status: "aguardando_codigo", code: CODE2 } }]);
    await t.flow.start(); await flush();
    expect(t.last().kind).toBe("qr");
    t.flow.askPhone();
    expect(t.last()).toEqual({ kind: "numero", notice: null, busy: false });
    expect(t.timers.size).toBe(0);
    expect(t.codigoCalls()).toHaveLength(0);
    await t.flow.requestCode("(61) 99999-0000");
    expect(t.last()).toMatchObject({ kind: "codigo", code: CODE, stale: false });
    expect(JSON.parse(t.codigoCalls()[0].body!)).toEqual({ phone: "(61) 99999-0000" });
    await t.advance(STATUS_INTERVAL_MS);
    expect(t.last()).toMatchObject({ kind: "codigo", code: CODE2 });
    expect(JSON.parse(t.codigoCalls()[1].body!)).toEqual({});
    expect(t.sent.filter((s) => s.url.endsWith("/status"))).toHaveLength(0);
  });

  it("conectou enquanto mostrava o código: sucesso, atualiza o card e para tudo", async () => {
    const t = setup([{ status: 200, body: { status: "aguardando_codigo", code: CODE } }, { status: 200, body: { status: "conectado" } }]);
    await t.flow.start(); await flush();
    t.flow.askPhone(); await t.flow.requestCode(PHONE);
    await t.advance(STATUS_INTERVAL_MS);
    expect(t.last()).toEqual({ kind: "conectado" });
    expect(t.onConnected).toHaveBeenCalledTimes(1);
    expect(t.timers.size).toBe(0);
  });

  it("número recusado (400) e limite (429): mostra a mensagem do servidor e fica no formulário; erro do gateway: mensagem fixa", async () => {
    const t = setup([{ status: 400, body: { error: "Digite o número do WhatsApp com DDD" } }, { status: 502, body: { error: `${TOKEN}` } }]);
    await t.flow.start(); await flush();
    t.flow.askPhone();
    await t.flow.requestCode("123");
    expect(t.last()).toEqual({ kind: "numero", notice: "Digite o número do WhatsApp com DDD", busy: false });
    await t.flow.requestCode(PHONE);
    expect(t.last()).toEqual({ kind: "numero", notice: MSG_CODE, busy: false });
  });

  it("sem código por 3 consultas seguidas: avisa que expirou; voltar ao QR pede um QR novo", async () => {
    const t = setup([{ status: 200, body: { status: "aguardando_codigo", code: CODE } }, { status: 200, body: { status: "sem_codigo" } }]);
    await t.flow.start(); await flush();
    t.flow.askPhone(); await t.flow.requestCode(PHONE);
    await t.advance(STATUS_INTERVAL_MS * 3);
    expect(t.last()).toMatchObject({ kind: "codigo", stale: true });
    await t.flow.backToQr();
    expect(t.last().kind).toBe("qr");
    expect(t.sent.filter((s) => s.url.endsWith("/qr"))).toHaveLength(2);
  });

  it("o fluxo e a tela não guardam o código: sem storage, console nem analytics", () => {
    for (const f of ["src/lib/gateway/connect-flow.ts", "src/components/gateway-connect-dialog.tsx", "src/app/api/gateway/[channelId]/codigo/route.ts"]) {
      const src = readFileSync(join(process.cwd(), f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1"); // só o código, sem os comentários
      expect(src).not.toMatch(/localStorage|sessionStorage|console\.|analytics|gtag|posthog/);
    }
  });
});
