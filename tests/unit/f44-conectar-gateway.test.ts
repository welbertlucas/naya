// F44: action "Conectar WhatsApp" (connectWhatsAppGateway). Sessão simulada (empresa enxergada + permissões), banco em memória e Evolution pelo fetch.
// Nenhuma chamada real, nenhuma instância real, ensaio2 não participa.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builder, h } from "./_fake-gateway-db";

const s = vi.hoisted(() => ({ user: true, visible: { "empresa-a": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } as Record<string, string>, perms: ["configuracoes"] as string[] }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("redirect não esperado"); }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: s.user ? { id: "u1" } : null } }) },
    // RLS: a pessoa só enxerga as empresas de s.visible
    from: () => ({ select: () => ({ eq: (_c: string, slug: string) => ({ maybeSingle: async () => ({ data: s.visible[slug] ? { id: s.visible[slug] } : null }) }) }) }),
    rpc: async (_n: string, a: { target: string }) => ({ data: Object.values(s.visible).includes(a.target) ? s.perms : [] }),
  }),
}));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ADMIN = "chave-global-do-gateway-00000001", BASE = "http://gateway-privado.local:8080";
let remote: Map<string, { token: string; webhook: unknown }>;
let calls: string[];
let netFail: ((path: string) => Response | null | undefined) | null;
const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "log")];

beforeEach(() => {
  h.tables.clear(); h.fail = null; remote = new Map(); calls = []; netFail = null;
  Object.assign(s, { user: true, visible: { "empresa-a": A }, perms: ["configuracoes"] });
  h.tables.set("clients", [{ id: A }, { id: B }]);
  logs.forEach((l) => l.mockReset().mockImplementation(() => undefined));
  vi.stubEnv("GATEWAY_BASE_URL", BASE); vi.stubEnv("GATEWAY_ADMIN_KEY", ADMIN); vi.stubEnv("GATEWAY_WEBHOOK_BASE_URL", "https://naya.test");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname, key = String((init.headers as Record<string, string>).apikey);
    calls.push(path);
    const injected = netFail?.(path); if (injected === null) throw new Error("rede"); if (injected) return injected;
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (path === "/instance/create") {
      if (remote.has(body.instanceName)) return Response.json({}, { status: 403 });
      remote.set(body.instanceName, { token: body.token, webhook: null }); return Response.json({}, { status: 201 });
    }
    const inst = remote.get(path.split("/").pop()!);
    if (!inst || inst.token !== key) return Response.json({}, { status: 404 });
    if (path.startsWith("/webhook/set/")) { inst.webhook = body.webhook; return Response.json({}, { status: 201 }); }
    return Response.json({ instance: { state: "close" } });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const form = (extra: Record<string, string> = {}) => { const f = new FormData(); f.set("slug", "empresa-a"); for (const [k, v] of Object.entries(extra)) f.set(k, v); return f; };
const connect = async (f = form()) => (await import("@/app/c/[slug]/configuracoes/actions")).connectWhatsAppGateway(f);
const table = (t: string) => h.tables.get(t) ?? [];
const SAFE_KEYS = ["channelId", "instanceCreated", "instanceName", "ok", "status", "webhookConfigured"];

describe("connectWhatsAppGateway: acesso", () => {
  it("sem login: nao_autenticado, nada é criado e o gateway não é chamado", async () => {
    s.user = false;
    expect(await connect()).toMatchObject({ ok: false, code: "nao_autenticado" });
    expect(table("channels")).toHaveLength(0); expect(calls).toHaveLength(0);
  });
  it("sem a permissão configuracoes: sem_permissao e nada acontece", async () => {
    s.perms = ["conversas", "agenda"];
    expect(await connect()).toMatchObject({ ok: false, code: "sem_permissao" });
    expect(table("channels")).toHaveLength(0); expect(calls).toHaveLength(0);
  });
  it("configuracoes e * bastam", async () => {
    expect((await connect()).ok).toBe(true);
    h.tables.clear(); h.tables.set("clients", [{ id: A }]); s.perms = ["*"];
    expect((await connect()).ok).toBe(true);
  });
  it("empresa que a pessoa não enxerga ou que não existe: mesma resposta de sem_permissao, sem tocar em nada", async () => {
    for (const slug of ["empresa-b", "nao-existe", "", "../x"]) expect(await connect(form({ slug })), slug).toMatchObject({ ok: false, code: "sem_permissao" });
    expect(table("channels")).toHaveLength(0); expect(calls).toHaveLength(0);
  });
  it("client_id (ou qualquer outro campo) vindo do navegador é ignorado: a empresa é a da sessão", async () => {
    const r = await connect(form({ client_id: B, clientId: B, channel_id: "x", instance: "outra" }));
    expect(r.ok).toBe(true);
    expect(table("channels").map((c) => c.client_id)).toEqual([A]);
    expect(table("gateway_instances").map((c) => c.client_id)).toEqual([A]);
    expect(table("secrets").every((x) => x.client_id === A)).toBe(true);
  });
  it("duas empresas: cada pessoa provisiona só a sua", async () => {
    await connect();
    Object.assign(s, { visible: { "empresa-b": B } });
    const f = new FormData(); f.set("slug", "empresa-b");
    expect((await connect(f)).ok).toBe(true);
    expect(table("channels").map((c) => c.client_id).sort()).toEqual([A, B]);
    f.set("slug", "empresa-a"); expect(await connect(f)).toMatchObject({ ok: false, code: "sem_permissao" }); // B não alcança a A
    expect(table("channels")).toHaveLength(2);
  });
});

describe("connectWhatsAppGateway: resultado e idempotência", () => {
  it("primeira chamada: só dados seguros, nada de segredo, e tudo criado", async () => {
    const r = await connect();
    if (!r.ok) throw new Error(r.message);
    expect(Object.keys(r).sort()).toEqual(SAFE_KEYS);
    expect(r).toMatchObject({ status: "desconectado", instanceCreated: true, webhookConfigured: true, instanceName: `naya-${r.channelId}` });
    const tokens = table("secrets").length;
    expect(tokens).toBe(2); expect(table("channels")).toHaveLength(1); expect(table("gateway_instances")).toHaveLength(1); expect(remote.size).toBe(1);
    const text = JSON.stringify(r) + JSON.stringify(logs.flatMap((l) => l.mock.calls));
    for (const secret of [ADMIN, "gateway-privado", ...[...remote.values()].map((i) => i.token)]) expect(text).not.toContain(secret);
    expect(text).not.toContain("qr");
  });
  it("segunda chamada: mesmo canal, nada novo (canal, instância, credencial, instância no gateway)", async () => {
    const a = await connect(), b = await connect();
    if (!a.ok || !b.ok) throw new Error("falhou");
    expect(b.channelId).toBe(a.channelId); expect(b.instanceCreated).toBe(false);
    expect(table("channels")).toHaveLength(1); expect(table("gateway_instances")).toHaveLength(1); expect(table("secrets")).toHaveLength(2);
    expect(calls.filter((p) => p === "/instance/create")).toHaveLength(1); expect(remote.size).toBe(1);
  });
  it("status reflete o gateway_instances: conectado continua conectado e a chamada não o derruba", async () => {
    const a = await connect(); if (!a.ok) throw new Error("falhou");
    table("gateway_instances")[0].status = "conectado";
    expect(await connect()).toMatchObject({ ok: true, status: "conectado", instanceCreated: false });
    expect(table("gateway_instances")[0].status).toBe("conectado");
  });
  it("parcialmente concluído (canal e instância já existem, credencial e gateway não): conclui sem duplicar", async () => {
    const ch = "11111111-1111-4111-8111-111111111111";
    h.tables.set("channels", [{ id: ch, client_id: A, kind: "whatsapp_gateway", external_id: `gw-${A}`, settings: {}, created_at: "1" }]);
    h.tables.set("gateway_instances", [{ id: "gi", client_id: A, channel_id: ch, driver: "evolution", instance_name: `naya-${ch}`, status: "desconectado" }]);
    expect(await connect()).toMatchObject({ ok: true, channelId: ch, instanceCreated: true });
    expect(table("channels")).toHaveLength(1); expect(table("gateway_instances")).toHaveLength(1); expect(table("secrets")).toHaveLength(2);
  });
  it("instância já existente no gateway com o token guardado: reaproveita", async () => {
    await connect(); table("gateway_instances")[0].status = "desconectado";
    remote.forEach((i) => { i.webhook = null; });
    expect(await connect()).toMatchObject({ ok: true, instanceCreated: false });
    expect([...remote.values()][0].webhook).not.toBeNull();
  });
  it("duplo clique (duas chamadas ao mesmo tempo): um canal, uma instância, um par de credenciais, uma instância no gateway", async () => {
    const [x, y] = await Promise.all([connect(), connect(), connect()]).then((rs) => rs);
    expect(x.ok && y.ok).toBe(true);
    expect(table("channels")).toHaveLength(1); expect(table("gateway_instances")).toHaveLength(1); expect(table("secrets")).toHaveLength(2); expect(remote.size).toBe(1);
  });
});

describe("connectWhatsAppGateway: erros seguros", () => {
  const noLeak = (r: unknown) => {
    const text = JSON.stringify(r) + JSON.stringify(logs.flatMap((l) => l.mock.calls));
    for (const secret of [ADMIN, "gateway-privado", "8080", "token", "x-naya-gateway-secret", ...[...remote.values()].map((i) => i.token)]) expect(text, secret).not.toContain(secret);
  };
  it("sem configuração do gateway no servidor: configuracao_ausente, antes de criar qualquer coisa", async () => {
    for (const name of ["GATEWAY_BASE_URL", "GATEWAY_ADMIN_KEY"]) {
      vi.stubEnv(name, "");
      const r = await connect();
      expect(r).toMatchObject({ ok: false, code: "configuracao_ausente" }); noLeak(r);
      expect(table("channels")).toHaveLength(0); expect(calls).toHaveLength(0);
      vi.stubEnv("GATEWAY_BASE_URL", BASE); vi.stubEnv("GATEWAY_ADMIN_KEY", ADMIN);
    }
    vi.stubEnv("GATEWAY_WEBHOOK_BASE_URL", ""); vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3000"); // sem endereço para o webhook
    expect(await connect()).toMatchObject({ ok: false, code: "configuracao_ausente" }); expect(table("channels")).toHaveLength(0);
  });
  it("gateway fora do ar, erro HTTP ou mensagem com segredos: gateway_indisponivel com texto fixo; a nova tentativa conclui", async () => {
    for (const down of [() => null, () => new Response(`boom ${ADMIN} ${BASE} token-secreto`, { status: 500 })]) {
      h.tables.clear(); h.tables.set("clients", [{ id: A }]); remote.clear(); s.perms = ["configuracoes"];
      netFail = (p) => (p === "/instance/create" ? down() : undefined);
      const r = await connect();
      expect(r).toMatchObject({ ok: false, code: "gateway_indisponivel" }); noLeak(r);
      expect(Object.keys(r).sort()).toEqual(["code", "message", "ok"]);
      netFail = null;
      expect(await connect()).toMatchObject({ ok: true }); expect(table("channels")).toHaveLength(1);
    }
  });
  it("falha ao configurar o webhook: gateway_indisponivel, a instância criada fica (nada é apagado) e a nova tentativa conclui", async () => {
    netFail = (p) => (p.startsWith("/webhook/set/") ? new Response(`erro ${ADMIN}`, { status: 500 }) : undefined);
    const r = await connect();
    expect(r).toMatchObject({ ok: false, code: "gateway_indisponivel" }); noLeak(r);
    expect(remote.size).toBe(1);
    netFail = null;
    expect(await connect()).toMatchObject({ ok: true, instanceCreated: false });
  });
  it("falha de persistência: falha com texto fixo, sem chamar o gateway, e a nova tentativa conclui", async () => {
    for (const fail of ["channels:insert", "gateway_instances:insert", "secrets:upsert"]) {
      h.tables.clear(); h.tables.set("clients", [{ id: A }]); remote.clear(); calls.length = 0;
      h.fail = fail;
      const r = await connect();
      expect(r, fail).toMatchObject({ ok: false, code: "falha" }); noLeak(r);
      expect(calls, fail).toHaveLength(0);
      h.fail = null;
      expect((await connect()).ok, fail).toBe(true);
    }
  });
  it("as mensagens são as fixas do projeto, nunca o texto vindo do provisionamento ou do gateway", async () => {
    netFail = (p) => (p === "/instance/create" ? new Response("segredo-do-gateway", { status: 500 }) : undefined);
    const r = await connect();
    expect(r.ok === false && r.message).toBe("Não foi possível falar com o serviço de conexão do WhatsApp agora. Tente de novo em instantes.");
  });
});
