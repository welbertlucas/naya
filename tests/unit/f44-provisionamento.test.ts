// F44: provisionamento do WhatsApp pelo gateway (canal + gateway_instances + credenciais + instância + webhook). Banco em memória com as restrições de
// unicidade do schema real; Evolution simulada pelo fetch (usa o driver de verdade); nenhuma rede, IA nem instância real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evolutionDriver } from "@/lib/gateway/evolution";
import { gatewayProvisionConfig, provisionGatewayChannel, type ProvisionConfig } from "@/lib/gateway/provision";
import { createCipheriv, randomBytes } from "node:crypto";
import { decrypt, encrypt } from "@/lib/secrets";

import { builder, db, h } from "./_fake-gateway-db";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ADMIN = "chave-global-do-gateway-00000001", BASE = "http://gateway-privado.local:8080", HOOK = "https://naya.test";
const config: ProvisionConfig = { baseUrl: BASE, adminKey: ADMIN, webhookBase: HOOK };

// Evolution simulada: instâncias por nome (com o token), webhook configurado por nome, e a lista de chamadas.
type Remote = { token: string; webhook: Record<string, unknown> | null };
let remote: Map<string, Remote>;
let calls: { method: string; path: string; key: string }[];
let netFail: ((path: string) => Response | null) | null;
const logs = { err: vi.spyOn(console, "error"), warn: vi.spyOn(console, "warn"), log: vi.spyOn(console, "log") };

beforeEach(() => {
  h.tables.clear(); h.fail = null; remote = new Map(); calls = []; netFail = null;
  h.tables.set("clients", [{ id: A }, { id: B }]);
  Object.values(logs).forEach((s) => s.mockReset().mockImplementation(() => undefined));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname, method = String(init.method), key = String((init.headers as Record<string, string>).apikey);
    calls.push({ method, path, key });
    const injected = netFail?.(path); if (netFail && injected === null) throw new Error("rede"); if (injected) return injected;
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (path === "/instance/create") {
      if (key !== ADMIN) return Response.json({}, { status: 401 });
      if (remote.has(body.instanceName)) return Response.json({ message: [`This name "${body.instanceName}" is already in use.`] }, { status: 403 });
      remote.set(body.instanceName, { token: body.token, webhook: null }); return Response.json({ instance: {} }, { status: 201 });
    }
    const name = path.split("/").pop()!, inst = remote.get(name);
    if (!inst) return Response.json({ message: "não existe" }, { status: 404 });
    if (key !== inst.token) return Response.json({}, { status: 401 });
    if (path.startsWith("/instance/connectionState/")) return Response.json({ instance: { instanceName: name, state: "close" } });
    if (path.startsWith("/webhook/set/")) { inst.webhook = body.webhook; return Response.json({ webhook: body.webhook }, { status: 201 }); }
    return Response.json({}, { status: 404 });
  });
});
afterEach(() => vi.unstubAllGlobals());

const table = (t: string) => h.tables.get(t) ?? [];
const run = (clientId = A, cfg = config) => provisionGatewayChannel(db, { clientId, config: cfg }, evolutionDriver);
const secretOf = (channelId: string, name: string) => decrypt(String(table("secrets").find((s) => s.owner_id === channelId && s.name === name)?.value_enc)) ?? "";
const allLogs = () => JSON.stringify([...logs.err.mock.calls, ...logs.warn.mock.calls, ...logs.log.mock.calls]);
function expectNoSecrets(value: unknown, channelId?: string) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const secrets = [ADMIN, "gateway-privado", ...(channelId ? [JSON.parse(secretOf(channelId, "bot_token")).token, secretOf(channelId, "webhook_secret")] : [])];
  for (const s of secrets) expect(text, String(s).slice(0, 6)).not.toContain(String(s));
}

describe("gatewayProvisionConfig", () => {
  const ok = { GATEWAY_BASE_URL: "http://127.0.0.1:8080/", GATEWAY_ADMIN_KEY: ADMIN };
  it("exige URL e chave do gateway, e um endereço do webhook utilizável", () => {
    expect(gatewayProvisionConfig({}).ok).toBe(false);
    expect(gatewayProvisionConfig({ ...ok, GATEWAY_ADMIN_KEY: "curta" }).ok).toBe(false);
    expect(gatewayProvisionConfig({ ...ok, GATEWAY_BASE_URL: "gateway" }).ok).toBe(false);
    expect(gatewayProvisionConfig(ok)).toMatchObject({ ok: false, error: expect.stringContaining("endereço público") }); // sem endereço: para antes de criar qualquer coisa
  });
  it("webhook: GATEWAY_WEBHOOK_BASE_URL (https, ou http local fora da Vercel); senão NEXT_PUBLIC_SITE_URL só se https público", () => {
    expect(gatewayProvisionConfig({ ...ok, GATEWAY_WEBHOOK_BASE_URL: "http://host.docker.internal:3000/" })).toEqual({ ok: true, config: { baseUrl: "http://127.0.0.1:8080", adminKey: ADMIN, webhookBase: "http://host.docker.internal:3000" } });
    expect(gatewayProvisionConfig({ ...ok, GATEWAY_WEBHOOK_BASE_URL: "http://host.docker.internal:3000", VERCEL_ENV: "production" }).ok).toBe(false);
    expect(gatewayProvisionConfig({ ...ok, GATEWAY_WEBHOOK_BASE_URL: "http://naya.example" }).ok).toBe(false); // http público nunca
    expect(gatewayProvisionConfig({ ...ok, GATEWAY_WEBHOOK_BASE_URL: "lixo" }).ok).toBe(false);
    expect(gatewayProvisionConfig({ ...ok, NEXT_PUBLIC_SITE_URL: "https://app.naya.test/" })).toMatchObject({ ok: true, config: { webhookBase: "https://app.naya.test" } });
    expect(gatewayProvisionConfig({ ...ok, NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }).ok).toBe(false);
    expect(gatewayProvisionConfig({ ...ok, NEXT_PUBLIC_SITE_URL: "https://localhost" }).ok).toBe(false);
  });
  it("o erro não cita a chave nem a URL do gateway", () => {
    const r = gatewayProvisionConfig({ GATEWAY_BASE_URL: BASE, GATEWAY_ADMIN_KEY: ADMIN });
    expect(r.ok).toBe(false); expectNoSecrets(r);
  });
});

describe("provisionamento: primeira execução", () => {
  it("cria canal, gateway_instances, as duas credenciais, a instância e o webhook, tudo da empresa certa", async () => {
    const r = await run();
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(table("channels")).toHaveLength(1);
    expect(table("channels")[0]).toMatchObject({ id: r.channelId, client_id: A, kind: "whatsapp_gateway", status: "desconectado", active: true, external_id: `gw-${A}` });
    expect(table("gateway_instances")).toEqual([expect.objectContaining({ client_id: A, channel_id: r.channelId, driver: "evolution", instance_name: `naya-${r.channelId}`, status: "desconectado" })]);
    expect(table("secrets").map((s) => [s.client_id, s.owner_kind, s.owner_id, s.name]).sort()).toEqual([[A, "channel", r.channelId, "bot_token"], [A, "channel", r.channelId, "webhook_secret"]]);
    const creds = JSON.parse(secretOf(r.channelId, "bot_token"));
    expect(creds).toMatchObject({ baseUrl: BASE, instance: `naya-${r.channelId}` });
    expect(creds.token).toMatch(/^[0-9a-f]{48}$/);
    expect(secretOf(r.channelId, "webhook_secret").length).toBeGreaterThanOrEqual(24);
    expect(r).toEqual({ ok: true, channelId: r.channelId, instanceName: `naya-${r.channelId}`, instanceCreated: true, webhookConfigured: true });
    // a instância foi criada com o token guardado, e o webhook aponta para a rota de produção com o segredo guardado NO CABEÇALHO
    expect(remote.get(`naya-${r.channelId}`)?.token).toBe(creds.token);
    const hook = remote.get(`naya-${r.channelId}`)!.webhook as { url: string; headers: Record<string, string>; events: string[] };
    expect(hook.url).toBe(`${HOOK}/api/webhooks/gateway`);
    expect(hook.headers["x-naya-gateway-secret"]).toBe(secretOf(r.channelId, "webhook_secret"));
    expect(hook.events.sort()).toEqual(["CONNECTION_UPDATE", "MESSAGES_UPSERT"]);
    expect(hook.url).not.toContain(secretOf(r.channelId, "webhook_secret"));
  });
  it("a chave global só vai na criação da instância; o resto usa o token da instância; nunca há DELETE", async () => {
    await run();
    expect(calls.filter((c) => c.key === ADMIN).map((c) => c.path)).toEqual(["/instance/create"]);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });
  it("nada devolvido nem logado carrega token, segredo, chave global ou endereço do gateway", async () => {
    const r = await run();
    expect(r.ok && Object.keys(r).sort()).toEqual(["channelId", "instanceCreated", "instanceName", "ok", "webhookConfigured"]);
    if (r.ok) expectNoSecrets(r, r.channelId);
    expect(allLogs()).not.toContain(ADMIN);
  });
  it("empresa inválida ou inexistente: nada é criado e o gateway nem é chamado", async () => {
    for (const id of ["nao-e-uuid", "cccccccc-cccc-4ccc-8ccc-cccccccccccc"]) expect((await run(id)).ok).toBe(false);
    expect(table("channels")).toHaveLength(0); expect(calls).toHaveLength(0);
  });
});

describe("provisionamento: idempotência", () => {
  it("segunda execução não duplica nada, reaproveita token e segredo, e reaplica o webhook", async () => {
    const a = await run(); const b = await run();
    if (!a.ok || !b.ok) throw new Error("falhou");
    expect(b.channelId).toBe(a.channelId); expect(b.instanceCreated).toBe(false);
    expect(table("channels")).toHaveLength(1); expect(table("gateway_instances")).toHaveLength(1); expect(table("secrets")).toHaveLength(2);
    expect(remote.size).toBe(1);
    expect(calls.filter((c) => c.path === "/instance/create")).toHaveLength(1);
    expect(calls.filter((c) => c.path.startsWith("/webhook/set/"))).toHaveLength(2);
  });
  it("canal existente da empresa (sem instância ainda): reaproveita o canal e cria o resto", async () => {
    h.tables.set("channels", [{ id: "11111111-1111-4111-8111-111111111111", client_id: A, kind: "whatsapp_gateway", external_id: "gw-x", settings: {}, created_at: "1" }]);
    const r = await run(); if (!r.ok) throw new Error("falhou");
    expect(r.channelId).toBe("11111111-1111-4111-8111-111111111111"); expect(table("channels")).toHaveLength(1);
    expect(table("gateway_instances")[0]).toMatchObject({ channel_id: r.channelId, client_id: A });
  });
  it("gateway_instance existente: usa o nome que já está nela", async () => {
    const ch = "11111111-1111-4111-8111-111111111111";
    h.tables.set("channels", [{ id: ch, client_id: A, kind: "whatsapp_gateway", external_id: "gw-x", settings: {}, created_at: "1" }]);
    h.tables.set("gateway_instances", [{ id: "gi", client_id: A, channel_id: ch, driver: "evolution", instance_name: "minha-instancia", status: "desconectado" }]);
    const r = await run(); if (!r.ok) throw new Error("falhou");
    expect(r.instanceName).toBe("minha-instancia"); expect(table("gateway_instances")).toHaveLength(1); expect(remote.has("minha-instancia")).toBe(true);
  });
  it("a instância já existe no gateway com o token guardado (queda depois de criar): reaproveita, sem criar de novo", async () => {
    const first = await run(); if (!first.ok) throw new Error("falhou");
    h.fail = null; table("gateway_instances")[0].status = "desconectado";
    remote.get(first.instanceName)!.webhook = null; // nova tentativa: o webhook ainda não tinha sido configurado
    const again = await run(); if (!again.ok) throw new Error("falhou");
    expect(again.instanceCreated).toBe(false); expect(remote.get(first.instanceName)!.webhook).not.toBeNull();
  });
  it("o endereço do gateway mudou: atualiza só o endereço na credencial, mantendo o token", async () => {
    const a = await run(); if (!a.ok) throw new Error("falhou");
    const tokenBefore = JSON.parse(secretOf(a.channelId, "bot_token")).token;
    const moved = { ...config, baseUrl: "http://gateway-novo.local:9000" };
    // a Evolution simulada responde em qualquer host; o que importa é a credencial gravada
    expect((await run(A, moved)).ok).toBe(true);
    expect(JSON.parse(secretOf(a.channelId, "bot_token"))).toMatchObject({ baseUrl: "http://gateway-novo.local:9000", token: tokenBefore });
  });
  it("canal de ensaio nunca é reaproveitado nem tocado: o provisionamento cria outro canal", async () => {
    const ens = "99999999-9999-4999-8999-999999999999";
    h.tables.set("channels", [{ id: ens, client_id: A, kind: "whatsapp_gateway", external_id: "ensaio-ensaio2", settings: { f44_ensaio: true, f44_instance: "ensaio2" }, created_at: "1" }]);
    h.tables.set("gateway_instances", [{ id: "gi", client_id: A, channel_id: ens, driver: "evolution", instance_name: "ensaio2", status: "conectado" }]);
    const r = await run(); if (!r.ok) throw new Error("falhou");
    expect(r.channelId).not.toBe(ens); expect(table("channels")).toHaveLength(2);
    expect(table("gateway_instances").find((g) => g.channel_id === ens)).toMatchObject({ instance_name: "ensaio2", status: "conectado" });
    expect(table("secrets").some((s) => s.owner_id === ens)).toBe(false);
    expect(calls.some((c) => c.path.endsWith("/ensaio2"))).toBe(false);
  });
});

describe("provisionamento: falhas ficam recuperáveis, sem apagar nada", () => {
  it("falha ao criar a instância: erro seguro, o banco já guarda a credencial, e a nova tentativa conclui sem duplicar", async () => {
    netFail = (p) => (p === "/instance/create" ? new Response(`boom ${ADMIN} ${BASE}`, { status: 500 }) : undefined as never);
    const r = await run();
    expect(r).toMatchObject({ ok: false, step: "gateway" });
    expectNoSecrets(r); expectNoSecrets(allLogs());
    expect(table("channels")).toHaveLength(1); expect(table("secrets")).toHaveLength(2); expect(remote.size).toBe(0);
    netFail = null;
    const again = await run();
    expect(again.ok && again.instanceCreated).toBe(true);
    expect(table("channels")).toHaveLength(1); expect(table("gateway_instances")).toHaveLength(1); expect(table("secrets")).toHaveLength(2); expect(remote.size).toBe(1);
  });
  it("falha de rede ao criar: mesmo comportamento", async () => {
    netFail = (p) => (p === "/instance/create" ? null : (undefined as never));
    expect(await run()).toMatchObject({ ok: false, step: "gateway" });
    netFail = null; expect((await run()).ok).toBe(true); expect(remote.size).toBe(1);
  });
  it("falha ao configurar o webhook: a instância criada NÃO é apagada; a nova tentativa só configura o webhook", async () => {
    netFail = (p) => (p.startsWith("/webhook/set/") ? new Response(`erro ${ADMIN}`, { status: 500 }) : (undefined as never));
    const r = await run();
    expect(r).toMatchObject({ ok: false, step: "webhook" });
    expectNoSecrets(r); expect(remote.size).toBe(1); expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    netFail = null;
    const again = await run();
    expect(again.ok && again.instanceCreated).toBe(false);
    expect(remote.size).toBe(1); expect(table("channels")).toHaveLength(1);
    expect([...remote.values()][0].webhook).not.toBeNull();
  });
  it("falha ao gravar no banco (canal, instância, credencial): para antes de tocar no gateway e a nova tentativa conclui", async () => {
    for (const [fail, step] of [["channels:insert", "canal"], ["gateway_instances:insert", "instancia"], ["secrets:upsert", "credencial"]] as const) {
      h.tables.clear(); h.tables.set("clients", [{ id: A }]); remote.clear(); calls.length = 0;
      h.fail = fail;
      const r = await run();
      expect(r, fail).toMatchObject({ ok: false, step });
      expect(calls, fail).toHaveLength(0); expectNoSecrets(r);
      h.fail = null;
      expect((await run()).ok, fail).toBe(true);
      expect(table("channels"), fail).toHaveLength(1); expect(table("gateway_instances"), fail).toHaveLength(1); expect(remote.size, fail).toBe(1);
    }
  });
  it("credenciais novas são gravadas em v2; reprovisionar não regrava, e um v1 legado é reaproveitado sem ser reescrito", async () => {
    const r = await run(); if (!r.ok) throw new Error("falhou");
    const rows = table("secrets").filter((x) => x.owner_id === r.channelId);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(String(row.value_enc)).toMatch(/^v2\.[0-9a-f]{12}\./);
    const before = rows.map((x) => x.value_enc);
    expect((await run()).ok).toBe(true);
    expect(table("secrets").filter((x) => x.owner_id === r.channelId).map((x) => x.value_enc)).toEqual(before); // idempotente: nada regravado
    // Registro antigo (v1) com as mesmas credenciais: continua valendo e não é convertido pelo provisionamento.
    const bot = table("secrets").find((x) => x.owner_id === r.channelId && x.name === "bot_token")!;
    const plain = secretOf(r.channelId, "bot_token");
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", Buffer.from(process.env.NAYA_SECRET!, "base64"), iv);
    const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    const legacy = ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(".");
    bot.value_enc = legacy;
    expect((await run()).ok).toBe(true);
    expect(bot.value_enc).toBe(legacy);
    expect(secretOf(r.channelId, "bot_token")).toBe(plain);
  });
  it("nome da instância em uso por OUTRA instância no gateway: erro claro, nada é sobrescrito", async () => {
    const first = await run(); if (!first.ok) throw new Error("falhou");
    remote.get(first.instanceName)!.token = "token-de-outra-instancia-0000000";
    const r = await run();
    expect(r).toMatchObject({ ok: false, step: "gateway", error: expect.stringContaining("em uso") });
    expect(remote.get(first.instanceName)!.token).toBe("token-de-outra-instancia-0000000");
  });
  it("credencial gravada ilegível ou de outra instância: para, sem chamar o gateway e sem regravar", async () => {
    const first = await run(); if (!first.ok) throw new Error("falhou");
    const row = table("secrets").find((s) => s.name === "bot_token")!;
    const good = row.value_enc;
    for (const bad of [encrypt("não é json"), encrypt(JSON.stringify({ baseUrl: BASE, instance: "outra", token: "token-de-teste-com-mais-de-16" })), "lixo-nao-cifrado"]) {
      row.value_enc = bad; calls.length = 0;
      expect(await run()).toMatchObject({ ok: false, step: "credencial" });
      expect(calls).toHaveLength(0); expect(row.value_enc).toBe(bad);
    }
    row.value_enc = good;
  });
});

describe("provisionamento: chamadas simultâneas (duplo clique)", () => {
  it("duas chamadas ao mesmo tempo: um canal, uma instância, um par de credenciais, uma instância no gateway, o mesmo token", async () => {
    const [a, b] = await Promise.all([run(), run()]);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.channelId).toBe(b.channelId);
    expect(table("channels")).toHaveLength(1); expect(table("gateway_instances")).toHaveLength(1); expect(table("secrets")).toHaveLength(2);
    expect(remote.size).toBe(1);
    expect(remote.get(a.instanceName)!.token).toBe(JSON.parse(secretOf(a.channelId, "bot_token")).token); // o gateway ficou com o token que o banco guardou
    expect(remote.get(a.instanceName)!.webhook).not.toBeNull();
    expect([a.instanceCreated, b.instanceCreated].filter(Boolean)).toHaveLength(1); // só uma criou
  });
  it("cinco chamadas ao mesmo tempo, e duas empresas em paralelo: nada duplica nem se mistura", async () => {
    const all = await Promise.all([run(A), run(A), run(A), run(B), run(B), run(A), run(B)]);
    expect(all.every((r) => r.ok)).toBe(true);
    expect(table("channels").filter((c) => c.client_id === A)).toHaveLength(1);
    expect(table("channels").filter((c) => c.client_id === B)).toHaveLength(1);
    expect(table("gateway_instances")).toHaveLength(2); expect(table("secrets")).toHaveLength(4); expect(remote.size).toBe(2);
  });
  it("perder a corrida do canal (23505) reaproveita o canal do vencedor em vez de falhar", async () => {
    const ch = "11111111-1111-4111-8111-111111111111";
    const original = h.tables;
    // o vencedor grava o canal depois da nossa primeira leitura e antes do nosso insert
    const racing = { from: (t: string) => {
      const q = builder(t) as Record<string, (...a: unknown[]) => unknown>;
      if (t === "channels") { const ins = q.insert; q.insert = (...a: unknown[]) => { h.tables.set("channels", [{ id: ch, client_id: A, kind: "whatsapp_gateway", external_id: `gw-${A}`, settings: {}, created_at: "0" }]); return ins(...a); }; }
      return q;
    } } as never;
    const r = await provisionGatewayChannel(racing, { clientId: A, config }, evolutionDriver);
    expect(original).toBe(h.tables);
    expect(r).toMatchObject({ ok: true, channelId: ch });
    expect(table("channels")).toHaveLength(1);
  });
});

describe("provisionamento: isolamento entre empresas", () => {
  it("duas empresas ficam com canais, instâncias e credenciais próprios, e uma não mexe nas linhas da outra", async () => {
    const a = await run(A), b = await run(B);
    if (!a.ok || !b.ok) throw new Error("falhou");
    expect(a.channelId).not.toBe(b.channelId); expect(a.instanceName).not.toBe(b.instanceName);
    for (const t of ["channels", "gateway_instances", "secrets"]) expect(table(t).filter((r) => r.client_id === A)).toHaveLength(t === "secrets" ? 2 : 1);
    expect(table("secrets").filter((s) => s.client_id === A).every((s) => s.owner_id === a.channelId)).toBe(true);
    expect(table("secrets").filter((s) => s.client_id === B).every((s) => s.owner_id === b.channelId)).toBe(true);
    expect(secretOf(a.channelId, "webhook_secret")).not.toBe(secretOf(b.channelId, "webhook_secret"));
    expect(JSON.parse(secretOf(a.channelId, "bot_token")).token).not.toBe(JSON.parse(secretOf(b.channelId, "bot_token")).token);
    // repetir a da empresa A não altera nada da B
    const snapshot = JSON.stringify(table("secrets").filter((s) => s.client_id === B));
    await run(A);
    expect(JSON.stringify(table("secrets").filter((s) => s.client_id === B))).toBe(snapshot);
  });
  it("canal de gateway que é de outra empresa nunca é reaproveitado", async () => {
    const chB = "22222222-2222-4222-8222-222222222222";
    h.tables.set("channels", [{ id: chB, client_id: B, kind: "whatsapp_gateway", external_id: "gw-b", settings: {}, created_at: "1" }]);
    const r = await run(A); if (!r.ok) throw new Error("falhou");
    expect(r.channelId).not.toBe(chB);
    expect(table("gateway_instances").every((g) => g.client_id === A && g.channel_id === r.channelId)).toBe(true);
    expect(table("secrets").some((s) => s.owner_id === chB)).toBe(false);
  });
});
