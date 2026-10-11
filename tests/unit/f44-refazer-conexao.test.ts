// F44/F30: "Refazer conexão" (rebuildWhatsAppGateway) quando a credencial do canal do gateway está ausente ou ilegível. Sessão simulada, banco em memória e Evolution pelo fetch.
// Nenhuma chamada real, nenhuma instância real, nenhum segredo real; a NAYA_SECRET não é tocada.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encrypt } from "@/lib/secrets";
import { builder, h } from "./_fake-gateway-db";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const s = vi.hoisted(() => ({ user: true, visible: { "empresa-a": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } as Record<string, string>, perms: ["configuracoes"] as string[] }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: s.user ? { id: "u1" } : null } }) },
    // RLS: empresas por slug; canais só da empresa A (as rotas /qr e /status leem o canal pela sessão)
    from: (t: string) => ({ select: () => ({ eq: (_c: string, v: string) => ({ maybeSingle: async () => ({ data: t === "clients" ? (s.visible[v] ? { id: s.visible[v] } : null) : (h.tables.get(t) ?? []).find((r) => r.id === v && r.client_id === A) ?? null }) }) }) }),
    rpc: async (_n: string, a: { target: string }) => ({ data: Object.values(s.visible).includes(a.target) ? s.perms : [] }),
  }),
}));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CH_A = "11111111-1111-4111-8111-111111111111", CH_B = "22222222-2222-4222-8222-222222222222", CH_E = "99999999-9999-4999-8999-999999999999";
const ADMIN = "chave-global-do-gateway-00000001", BASE = "http://gateway-privado.local:8080";
const OLD_BAD = "v1.AAAA.BBBB.CCCC", OLD_HOOK_BAD = "v1.DDDD.EEEE.FFFF", QR = "iVBORw0KGgoAAAANSUhEUgAAAQ";
const OLD = "naya-old";

let remote: Map<string, { token: string; webhook: unknown }>;
let calls: string[];
let netFail: ((path: string) => Response | null | undefined) | null;
const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "log")];

const table = (t: string) => h.tables.get(t) ?? [];
const sec = (id: string, client: string, name: string, v: string) => ({ client_id: client, owner_kind: "channel", owner_id: id, name, value_enc: v });
const secretOf = (id: string, name: string) => table("secrets").find((x) => x.owner_id === id && x.name === name);
const instOf = (id: string) => table("gateway_instances").find((g) => g.channel_id === id)!;
const chanOf = (id: string) => table("channels").find((c) => c.id === id)!;

beforeEach(() => {
  h.tables.clear(); h.fail = null; remote = new Map(); calls = []; netFail = null;
  Object.assign(s, { user: true, visible: { "empresa-a": A }, perms: ["configuracoes"] });
  logs.forEach((l) => l.mockReset().mockImplementation(() => undefined));
  vi.stubEnv("GATEWAY_BASE_URL", BASE); vi.stubEnv("GATEWAY_ADMIN_KEY", ADMIN); vi.stubEnv("GATEWAY_WEBHOOK_BASE_URL", "https://naya.test");
  h.tables.set("clients", [{ id: A, slug: "empresa-a" }, { id: B, slug: "empresa-b" }]);
  const ch = (id: string, client: string, created: string, extra: Record<string, unknown> = {}) => ({ id, client_id: client, kind: "whatsapp_gateway", external_id: `gw-${id}`, active: true, status: "conectado", settings: {}, created_at: created, ...extra });
  h.tables.set("channels", [ch(CH_E, A, "2026-10-05", { external_id: "ensaio-x", settings: { f44_ensaio: true } }), ch(CH_A, A, "2026-10-08"), ch(CH_B, B, "2026-10-08")]);
  const gi = (id: string, client: string, name: string) => ({ id: `gi-${id}`, client_id: client, channel_id: id, driver: "evolution", instance_name: name, status: "conectado", connected_at: "2026-10-08T01:24:44Z" });
  h.tables.set("gateway_instances", [gi(CH_A, A, OLD), gi(CH_B, B, "naya-b"), gi(CH_E, A, "ensaio2")]);
  h.tables.set("secrets", [
    sec(CH_A, A, "bot_token", OLD_BAD), sec(CH_A, A, "webhook_secret", OLD_HOOK_BAD),
    sec(CH_B, B, "bot_token", encrypt(JSON.stringify({ baseUrl: BASE, instance: "naya-b", token: "token-do-canal-da-empresa-b-0001" }))),
    sec(CH_E, A, "bot_token", encrypt(JSON.stringify({ baseUrl: BASE, instance: "ensaio2", token: "token-do-canal-de-ensaio-0000001" }))),
    { client_id: A, owner_kind: "client", owner_id: A, name: "google", value_enc: "v1.GGGG.HHHH.IIII" },
  ]);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname, key = String((init.headers as Record<string, string>).apikey);
    calls.push(`${init.method} ${path}`);
    const injected = netFail?.(path); if (injected === null) throw new Error("rede"); if (injected) return injected;
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (path === "/instance/create") {
      if (remote.has(body.instanceName)) return Response.json({}, { status: 403 });
      remote.set(body.instanceName, { token: body.token, webhook: null }); return Response.json({}, { status: 201 });
    }
    const inst = remote.get(path.split("/").pop()!);
    if (!inst || inst.token !== key) return Response.json({}, { status: 404 });
    if (path.startsWith("/webhook/set/")) { inst.webhook = body.webhook; return Response.json({}, { status: 201 }); }
    if (path.startsWith("/instance/connect/")) return Response.json({ base64: `data:image/png;base64,${QR}AAAAAAAAAAAAAAAA`, count: 1 });
    return Response.json({ instance: { state: "close" } });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const form = (extra: Record<string, string> = {}) => { const f = new FormData(); f.set("slug", "empresa-a"); for (const [k, v] of Object.entries(extra)) f.set(k, v); return f; };
const rebuild = async (f = form()) => (await import("@/app/c/[slug]/configuracoes/actions")).rebuildWhatsAppGateway(f);
const connect = async () => (await import("@/app/c/[slug]/configuracoes/actions")).connectWhatsAppGateway(form());
const credState = async (id: string, client = A) => (await import("@/lib/gateway/connection")).gatewayCredentialState({ from: builder } as never, { clientId: client, channelId: id });
const snapshot = () => JSON.stringify([table("channels"), table("gateway_instances"), table("secrets")]);
const noLeak = (r: unknown) => {
  const t = JSON.stringify(r) + JSON.stringify(logs.flatMap((l) => l.mock.calls));
  for (const x of [ADMIN, "gateway-privado", "8080", OLD_BAD, OLD_HOOK_BAD, QR]) expect(t).not.toContain(x);
};

describe("refazer conexão: acesso", () => {
  it("sem login: nao_autenticado, nada muda e o gateway não é chamado", async () => {
    s.user = false; const before = snapshot();
    expect(await rebuild()).toMatchObject({ ok: false, code: "nao_autenticado" });
    expect(snapshot()).toBe(before); expect(calls).toHaveLength(0);
  });
  it("sem a permissão configuracoes: sem_permissao; configuracoes e * bastam", async () => {
    s.perms = ["conversas"]; const before = snapshot();
    expect(await rebuild()).toMatchObject({ ok: false, code: "sem_permissao" });
    expect(snapshot()).toBe(before); expect(calls).toHaveLength(0);
    s.perms = ["*"]; expect((await rebuild()).ok).toBe(true);
  });
  it("empresa que a pessoa não enxerga ou não existe: sem_permissao; client_id e outros campos do navegador são ignorados", async () => {
    const before = snapshot();
    for (const slug of ["empresa-b", "nao-existe", "", "../x"]) expect(await rebuild(form({ slug })), slug).toMatchObject({ ok: false, code: "sem_permissao" });
    expect(snapshot()).toBe(before); expect(calls).toHaveLength(0);
    expect((await rebuild(form({ client_id: B, channel_id: CH_B, instance: "outra" }))).ok).toBe(true);
    expect(instOf(CH_B).instance_name).toBe("naya-b"); expect(secretOf(CH_B, "bot_token")!.value_enc).toBe(table("secrets")[2].value_enc);
  });
  it("ambiente sem gateway configurado: configuracao_ausente e nada muda", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", ""); const before = snapshot();
    expect(await rebuild()).toMatchObject({ ok: false, code: "configuracao_ausente" });
    expect(snapshot()).toBe(before); expect(calls).toHaveLength(0);
  });
});

describe("refazer conexão: só quando a credencial está indisponível", () => {
  it("credencial em ordem: recusa, nada muda e o gateway não é chamado (para isso existe Desconectar)", async () => {
    h.tables.set("secrets", table("secrets").map((x) => (x.owner_id === CH_A && x.name === "bot_token" ? { ...x, value_enc: encrypt(JSON.stringify({ baseUrl: BASE, instance: OLD, token: "token-valido-da-instancia-0001" })) } : x)));
    const before = snapshot();
    const r = await rebuild();
    expect(r).toMatchObject({ ok: false, code: "falha" }); expect((r as { message: string }).message).toMatch(/em ordem/);
    expect(snapshot()).toBe(before); expect(calls).toHaveLength(0);
  });
  it("sem canal de gateway (ou só o de ensaio): recusa e não cria nada", async () => {
    h.tables.set("channels", table("channels").filter((c) => c.id === CH_E || c.client_id === B)); const before = snapshot();
    expect(await rebuild()).toMatchObject({ ok: false, code: "falha" });
    expect(snapshot()).toBe(before); expect(calls).toHaveLength(0);
  });
});

describe.each([
  ["ilegível (não abre com a chave atual)", () => undefined],
  ["ausente (sem registro)", () => h.tables.set("secrets", table("secrets").filter((x) => !(x.owner_id === CH_A && (x.name === "bot_token" || x.name === "webhook_secret"))))],
  ["ilegível (abre, mas não é uma credencial)", () => h.tables.set("secrets", table("secrets").map((x) => (x.owner_id === CH_A && x.name === "bot_token" ? { ...x, value_enc: encrypt("não é json") } : x)))],
])("refazer conexão com credencial %s", (_n, prepare) => {
  beforeEach(() => { prepare(); });

  it("sucesso: instância nova (nome novo), credenciais novas legíveis só deste canal, estado desconectado (nunca conectado) e o canal devolvido para o QR", async () => {
    expect((await credState(CH_A)).status).not.toBe("ok");
    const others = JSON.stringify(table("secrets").filter((x) => x.owner_id !== CH_A));
    const secretsBefore = table("secrets").length;
    const r = await rebuild();
    expect(r).toMatchObject({ ok: true, channelId: CH_A, status: "desconectado", instanceCreated: true, webhookConfigured: true });
    const name = (r as { instanceName: string }).instanceName;
    expect(name).toMatch(new RegExp(`^naya-${CH_A}-[0-9a-f]{8}$`)); expect(name).not.toBe(OLD);
    expect(instOf(CH_A)).toMatchObject({ instance_name: name, status: "desconectado" }); expect(chanOf(CH_A).status).toBe("desconectado");
    const st = await credState(CH_A); expect(st.status).toBe("ok");
    if (st.status === "ok") expect(st.creds).toMatchObject({ instance: name, baseUrl: BASE });
    expect(secretOf(CH_A, "webhook_secret")).toBeTruthy(); expect(secretOf(CH_A, "webhook_secret")!.value_enc).not.toBe(OLD_HOOK_BAD);
    expect(JSON.stringify(table("secrets").filter((x) => x.owner_id !== CH_A))).toBe(others); // segredos de outros canais, do ensaio e da empresa: intactos
    expect(table("secrets").length).toBeGreaterThanOrEqual(secretsBefore); // nada foi apagado
    expect([...remote.keys()]).toEqual([name]); expect(remote.get(name)!.webhook).toBeTruthy();
    expect(calls.some((c) => /DELETE|logout|delete/i.test(c))).toBe(false); // a instância antiga nunca é apagada nem desconectada
    expect(instOf(CH_B)).toMatchObject({ instance_name: "naya-b", status: "conectado" }); expect(chanOf(CH_B).status).toBe("conectado");
    expect(instOf(CH_E)).toMatchObject({ instance_name: "ensaio2" });
    expect(Object.keys(r).sort()).toEqual(["channelId", "instanceCreated", "instanceName", "ok", "status", "webhookConfigured"]); noLeak(r);
  });

  it("depois de refazer, o QR do canal é gerado com a credencial nova e o canal só vira conectado quando o gateway confirmar", async () => {
    const r = await rebuild(); expect(r.ok).toBe(true);
    (await import("@/lib/gateway/channel-access")).resetQrRateLimit(); // limite de 1 QR a cada 5 s por canal: em memória, compartilhado entre os casos
    const { GET } = await import("@/app/api/gateway/[channelId]/qr/route");
    const res = await GET(new Request("http://localhost/x"), { params: Promise.resolve({ channelId: CH_A }) });
    const body = await res.json();
    expect(res.status).toBe(200); expect(body).toMatchObject({ status: "aguardando_qr", count: 1 }); expect(body.qr).toContain(QR);
    expect(instOf(CH_A).status).toBe("aguardando_qr"); expect(chanOf(CH_A).status).toBe("desconectado");
  });

  it("segunda chamada (conexão parada, credencial já nova): não troca nada, retoma o provisionamento e não cria outra instância", async () => {
    const first = await rebuild(); expect(first.ok).toBe(true);
    const secrets = JSON.stringify(table("secrets")), name = instOf(CH_A).instance_name;
    const r = await rebuild();
    expect(r).toMatchObject({ ok: true, channelId: CH_A, instanceName: name, instanceCreated: false });
    expect(instOf(CH_A).instance_name).toBe(name); expect(JSON.stringify(table("secrets"))).toBe(secrets); expect(remote.size).toBe(1);
  });
  it("credencial nova em ordem e conexão já conectada: recusa (use Desconectar) e não toca em nada", async () => {
    expect((await rebuild()).ok).toBe(true);
    instOf(CH_A).status = "conectado"; chanOf(CH_A).status = "conectado"; const before = snapshot(); calls.length = 0;
    const r = await rebuild();
    expect(r).toMatchObject({ ok: false, code: "falha" }); expect((r as { message: string }).message).toMatch(/em ordem/);
    expect(snapshot()).toBe(before); expect(calls).toHaveLength(0);
  });

  it("dois cliques ao mesmo tempo: uma só instância no gateway, o nome do banco confere com a credencial e nenhuma é trocada duas vezes", async () => {
    const results = await Promise.all([rebuild(), rebuild()]);
    expect(results.some((r) => r.ok)).toBe(true);
    expect(remote.size).toBe(1);
    const st = await credState(CH_A); expect(st.status).toBe("ok");
    if (st.status === "ok") { expect(st.creds.instance).toBe(instOf(CH_A).instance_name); expect([...remote.keys()]).toEqual([st.creds.instance]); }
  });

  it("falha no gateway: 'Tentar de novo' do próprio Refazer retoma a mesma instância (sem recusar com 'em ordem' e sem trocar credenciais)", async () => {
    netFail = (p) => (p === "/instance/create" ? new Response("{}", { status: 500 }) : undefined);
    expect(await rebuild()).toMatchObject({ ok: false, code: "gateway_indisponivel" });
    const name = instOf(CH_A).instance_name, secrets = JSON.stringify(table("secrets"));
    netFail = null;
    expect(await rebuild()).toMatchObject({ ok: true, channelId: CH_A, instanceName: name, instanceCreated: true });
    expect(JSON.stringify(table("secrets"))).toBe(secrets); expect([...remote.keys()]).toEqual([name]);
  });

  it("ordem das gravações: o bot_token (que define 'em ordem') vai por último; se ele falhar, o canal continua recuperável por Refazer (sem beco sem saída)", async () => {
    h.fail = "secrets:upsert:bot_token";
    expect(await rebuild()).toMatchObject({ ok: false, code: "falha" });
    expect(secretOf(CH_A, "webhook_secret")!.value_enc).not.toBe(OLD_HOOK_BAD); // o webhook_secret novo já tinha sido gravado
    expect((await credState(CH_A)).status).not.toBe("ok"); expect(remote.size).toBe(0); expect(calls).toHaveLength(0);
    h.fail = null;
    expect((await rebuild()).ok).toBe(true); expect(remote.size).toBe(1); expect((await credState(CH_A)).status).toBe("ok");
  });

  it("falha no gateway ao criar a instância: gateway_indisponivel, estado desconectado e credenciais novas legíveis; 'Conectar WhatsApp' continua sem duplicar", async () => {
    netFail = (p) => (p === "/instance/create" ? new Response(`boom ${ADMIN}`, { status: 500 }) : undefined);
    const r = await rebuild();
    expect(r).toMatchObject({ ok: false, code: "gateway_indisponivel" }); noLeak(r);
    expect(instOf(CH_A).status).toBe("desconectado"); expect(chanOf(CH_A).status).toBe("desconectado");
    expect((await credState(CH_A)).status).toBe("ok"); expect(remote.size).toBe(0);
    netFail = null;
    const c = await connect();
    expect(c).toMatchObject({ ok: true, channelId: CH_A }); expect(remote.size).toBe(1);
    expect([...remote.keys()][0]).toBe(instOf(CH_A).instance_name);
  });

  it("falha ao configurar o webhook: gateway_indisponivel; tentar de novo reaproveita a mesma instância", async () => {
    netFail = (p) => (p.startsWith("/webhook/set/") ? new Response("{}", { status: 500 }) : undefined);
    expect(await rebuild()).toMatchObject({ ok: false, code: "gateway_indisponivel" });
    expect(remote.size).toBe(1); expect(instOf(CH_A).status).toBe("desconectado");
    netFail = null;
    expect(await connect()).toMatchObject({ ok: true }); expect(remote.size).toBe(1);
  });

  it("falha ao gravar as credenciais novas: falha, nada foi criado no gateway, canal desconectado; refazer de novo funciona", async () => {
    h.fail = "secrets:upsert";
    const r = await rebuild(); expect(r).toMatchObject({ ok: false, code: "falha" }); noLeak(r);
    expect(remote.size).toBe(0); expect(calls).toHaveLength(0);
    expect(instOf(CH_A).status).toBe("desconectado"); expect(chanOf(CH_A).status).toBe("desconectado");
    expect((await credState(CH_A)).status).not.toBe("ok");
    h.fail = null;
    expect((await rebuild()).ok).toBe(true); expect(remote.size).toBe(1);
  });

  it("falha ao trocar a instância no banco: falha e NADA muda (nem credenciais, nem canal conectado), sem chamar o gateway", async () => {
    h.fail = "gateway_instances:update"; const before = snapshot();
    expect(await rebuild()).toMatchObject({ ok: false, code: "falha" });
    expect(snapshot()).toBe(before); expect(calls).toHaveLength(0);
  });
});

describe("refazer conexão: canal sem linha em gateway_instances", () => {
  it("cria a instância no banco com o nome novo, desconectada, e segue até o gateway", async () => {
    h.tables.set("gateway_instances", table("gateway_instances").filter((g) => g.channel_id !== CH_A));
    const r = await rebuild();
    expect(r).toMatchObject({ ok: true, channelId: CH_A, status: "desconectado" });
    expect(instOf(CH_A)).toMatchObject({ driver: "evolution", status: "desconectado" }); expect(remote.size).toBe(1);
  });
});

describe("refazer conexão: tela", () => {
  const html = (credentialUnavailable: boolean, status = "conectado", rebuildAvailable?: boolean) => import("@/components/gateway-channel-card").then(({ GatewayChannelCard, pickGatewayCard }) => renderToStaticMarkup(createElement(GatewayChannelCard, {
    slug: "empresa-a", card: pickGatewayCard([{ id: "a", kind: "whatsapp_gateway", name: "x", status }], [{ channel_id: "a", status }]),
    connect: vi.fn(), disconnect: vi.fn(), credentialUnavailable, rebuild: vi.fn(), ...(rebuildAvailable === undefined ? {} : { rebuildAvailable }),
  })));
  const text = (x: string) => x.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  it("credencial indisponível: explica o problema e oferece só Refazer conexão (nem Desconectar nem Conectar, que não funcionariam)", async () => {
    for (const st of ["conectado", "desconectado", "erro"]) {
      const x = await html(true, st);
      expect(text(x)).toContain("Refazer conexão"); expect(text(x)).toContain("não consegue usar a credencial");
      expect(x).not.toContain("Desconectar WhatsApp"); expect(x).not.toContain("Conectar WhatsApp"); expect(x).not.toContain("Reconectar");
    }
    expect(text(await html(true, "conectado"))).toContain("aparece como conectado mas não envia");
  });
  it("credencial em ordem: o card não muda (Desconectar quando conectado, Conectar quando não), sem Refazer conexão", async () => {
    expect(text(await html(false))).toContain("Desconectar WhatsApp"); expect(text(await html(false))).not.toContain("Refazer conexão");
    expect(text(await html(false, "desconectado"))).toContain("Conectar WhatsApp");
  });
  it("a confirmação avisa o que muda (credenciais antigas substituídas, sessão antiga pode continuar ativa) e só então oferece Refazer/Cancelar", async () => {
    const { GatewayRebuildView, REBUILD_NOTICE } = await import("@/components/gateway-connect-dialog");
    const idle = renderToStaticMarkup(createElement(GatewayRebuildView, { stage: "ocioso", onAsk: vi.fn(), onConfirm: vi.fn(), onCancel: vi.fn() }));
    expect(text(idle)).toContain("Refazer conexão"); expect(idle).not.toContain("alertdialog");
    const ask = renderToStaticMarkup(createElement(GatewayRebuildView, { stage: "confirmar", onAsk: vi.fn(), onConfirm: vi.fn(), onCancel: vi.fn() }));
    expect(ask).toContain("alertdialog"); expect(text(ask)).toContain(REBUILD_NOTICE); expect(text(ask)).toContain("Cancelar");
    expect(REBUILD_NOTICE).toMatch(/substituídas e não podem ser recuperadas/); expect(REBUILD_NOTICE).toMatch(/pode continuar conectado/);
  });
  it("gateway NÃO configurado no servidor: no lugar do botão, um aviso claro (sem oferecer uma ação que o ambiente não executa), e nada de Conectar/Desconectar", async () => {
    for (const st of ["conectado", "desconectado", "erro"]) {
      const x = await html(true, st, false);
      expect(x).toContain('data-recovery="gateway-nao-configurado"'); expect(text(x)).toContain("não está configurada neste ambiente");
      expect(text(x)).not.toContain("Refazer conexão"); expect(x).not.toContain("Desconectar WhatsApp"); expect(x).not.toContain("Conectar WhatsApp");
    }
  });
  it("gateway configurado: o botão Refazer conexão aparece como antes (e é o padrão quando a informação não vem)", async () => {
    for (const x of [await html(true, "conectado", true), await html(true, "conectado")]) {
      expect(text(x)).toContain("Refazer conexão"); expect(x).not.toContain("gateway-nao-configurado");
    }
  });
  it("com a credencial em ordem, a disponibilidade do gateway não muda o card (Conectar/Desconectar seguem iguais)", async () => {
    expect(text(await html(false, "conectado", false))).toContain("Desconectar WhatsApp");
    expect(text(await html(false, "desconectado", false))).toContain("Conectar WhatsApp");
  });
  it("a página só repassa um sim/não vindo de gatewayProvisionConfig (nada de URL, chave ou token para o cliente)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/app/c/[slug]/configuracoes/canais/page.tsx", "utf8");
    expect(src).toContain("rebuildAvailable={gatewayProvisionConfig().ok}");
    expect(src).not.toMatch(/GATEWAY_(BASE_URL|ADMIN_KEY|WEBHOOK_BASE_URL)/);
    const html = renderToStaticMarkup(createElement((await import("@/components/gateway-channel-card")).GatewayChannelCard, { slug: "s", card: { id: "a", status: "conectado", connectedAt: null }, connect: vi.fn(), disconnect: vi.fn(), credentialUnavailable: true, rebuild: vi.fn(), rebuildAvailable: false }));
    for (const x of ["http", "ADMIN", "token", "secret"]) expect(html.toLowerCase()).not.toContain(x.toLowerCase());
  });
});
