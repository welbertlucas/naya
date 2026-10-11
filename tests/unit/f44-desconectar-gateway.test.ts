// F44: "Desconectar WhatsApp". Logout NO gateway (simulado pelo fetch), banco em memória, sessão simulada. Nenhuma Evolution real, nenhuma sessão real,
// e nenhuma instância (nem a ensaio2, nem a naya-b07b…) participa.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encrypt } from "@/lib/secrets";
import { builder, h } from "./_fake-gateway-db";

const s = vi.hoisted(() => ({ user: true, perms: ["configuracoes"] as string[], pending: [] as Promise<unknown>[] }));
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => { s.pending.push(fn()); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("redirect não esperado"); }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder }) }));
// Sessão: enxerga só os canais da empresa A (RLS).
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: s.user ? { id: "u1" } : null } }) },
    from: (t: string) => ({ select: () => ({ eq: (_c: string, id: string) => ({ maybeSingle: async () => ({ data: (h.tables.get(t) ?? []).find((r) => r.id === id && r.client_id === A) ?? null }) }) }) }),
    rpc: async () => ({ data: s.perms }),
  }),
}));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CH_A = "11111111-1111-4111-8111-111111111111", CH_B = "22222222-2222-4222-8222-222222222222", CH_E = "99999999-9999-4999-8999-999999999999";
const TOKEN = "token-da-instancia-de-teste-0001", BASE = "http://gateway-privado.local:8080", HOOK_SECRET = "segredo-do-webhook-da-empresa-a-xxxx", QR = "iVBORw0KGgoAAAANSUhEUgAAAQ";

// Gateway simulado: estado da instância, calls registradas; o logout fecha na hora (closeNow) ou só depois (o connection.update chega à parte).
let state: "open" | "close" | "connecting", closeNow: boolean, calls: string[];
let logoutReply: (() => Response | null) | null, stateReply: (() => Response | null) | null, infoReply: (() => Response | null) | null;
const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "log")];

beforeEach(() => {
  h.tables.clear(); h.fail = null; Object.assign(s, { user: true, perms: ["configuracoes"], pending: [] });
  state = "open"; closeNow = true; calls = []; logoutReply = null; stateReply = null; infoReply = null;
  logs.forEach((l) => l.mockReset().mockImplementation(() => undefined));
  const ch = (id: string, client: string, extra: Record<string, unknown> = {}) => ({ id, client_id: client, kind: "whatsapp_gateway", external_id: `gw-${client}`, active: true, status: "conectado", settings: {}, ...extra });
  h.tables.set("channels", [ch(CH_A, A), ch(CH_B, B), ch(CH_E, A, { external_id: "ensaio-ensaio2", settings: { f44_ensaio: true } })]);
  const gi = (id: string, client: string, name: string) => ({ id: `gi-${id}`, client_id: client, channel_id: id, driver: "evolution", instance_name: name, status: "conectado", connected_at: "2026-10-08T01:24:44.401+00:00" });
  h.tables.set("gateway_instances", [gi(CH_A, A, "naya-a"), gi(CH_B, B, "naya-b"), gi(CH_E, A, "ensaio2")]);
  const sec = (id: string, client: string, name: string, v: string) => ({ client_id: client, owner_kind: "channel", owner_id: id, name, value_enc: encrypt(v) });
  const creds = (i: string) => JSON.stringify({ baseUrl: BASE, instance: i, token: TOKEN });
  h.tables.set("secrets", [sec(CH_A, A, "bot_token", creds("naya-a")), sec(CH_A, A, "webhook_secret", HOOK_SECRET), sec(CH_B, B, "bot_token", creds("naya-b")), sec(CH_E, A, "bot_token", creds("ensaio2"))]);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname, method = String(init.method);
    calls.push(`${method} ${path}`);
    if (path.startsWith("/instance/logout/")) {
      const r = logoutReply?.(); if (r === null) throw new Error("rede"); if (r) return r;
      if (state === "close") return Response.json({ message: "not connected" }, { status: 400 });
      if (closeNow) state = "close";
      return Response.json({ status: "SUCCESS", error: false, response: { message: "Instance logged out" } });
    }
    if (path.startsWith("/instance/connectionState/")) { const r = stateReply?.(); if (r === null) throw new Error("rede"); if (r) return r; return Response.json({ instance: { instanceName: "naya-a", state } }); }
    if (path.startsWith("/instance/connect/")) {
      if (state === "close") { state = "connecting"; return Response.json({ base64: `data:image/png;base64,${QR}AAAAAAAAAAAAAAAA`, count: 1 }); }
      return state === "open" ? Response.json({ instance: { instanceName: "naya-a", state: "open" } }) : Response.json({ base64: `data:image/png;base64,${QR}AAAAAAAAAAAAAAAA`, count: 2 });
    }
    if (path === "/instance/fetchInstances") { const r = infoReply?.(); if (r === null) throw new Error("rede"); if (r) return r; return Response.json([{ name: "naya-a", token: TOKEN, ownerJid: "5511912345678@s.whatsapp.net" }]); }
    return Response.json({}, { status: 404 });
  });
});
afterEach(() => vi.unstubAllGlobals());

const table = (t: string) => h.tables.get(t) ?? [];
const row = (t: string, id: string) => table(t).find((r) => r.id === id || r.channel_id === id)!;
const run = async (id: string) => (await import("@/lib/gateway/disconnect")).disconnectGateway(id);
const form = (extra: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(extra)) f.set(k, v); return f; };
const noLeak = (r: unknown) => { const t = JSON.stringify(r) + JSON.stringify(logs.flatMap((l) => l.mock.calls)); for (const x of [TOKEN, "gateway-privado", "8080", HOOK_SECRET, "naya-a", QR]) expect(t).not.toContain(x); };

describe("desconectar: logout no gateway", () => {
  it("chama o logout da instância certa (DELETE /instance/logout/<instância>), confere o estado e sincroniza instância E canal pelo mesmo caminho", async () => {
    const r = await run(CH_A);
    expect(r).toEqual({ ok: true, channelId: CH_A, status: "desconectado", confirmed: true });
    expect(calls).toEqual(["DELETE /instance/logout/naya-a", "GET /instance/connectionState/naya-a"]);
    expect(row("gateway_instances", CH_A).status).toBe("desconectado"); expect(row("channels", CH_A).status).toBe("desconectado");
    noLeak(r);
  });
  it("preserva canal, gateway_instances, credenciais e nome da instância; nada é apagado (nem no gateway)", async () => {
    const before = JSON.stringify([table("channels").length, table("gateway_instances").length, table("secrets").length, row("gateway_instances", CH_A).instance_name, row("channels", CH_A).external_id]);
    await run(CH_A);
    expect(JSON.stringify([table("channels").length, table("gateway_instances").length, table("secrets").length, row("gateway_instances", CH_A).instance_name, row("channels", CH_A).external_id])).toBe(before);
    expect(row("channels", CH_A).active).toBe(true);
    expect(calls.some((c) => /instance\/(delete|create)/.test(c) || (c.startsWith("DELETE") && !c.includes("/instance/logout/")))).toBe(false);
    expect(row("gateway_instances", CH_A).connected_at).toBe("2026-10-08T01:24:44.401+00:00"); // o histórico da conexão fica
  });
  it("o gateway ainda não fechou (logout ok, estado ainda open): não grava nada; o connection.update do webhook conclui", async () => {
    closeNow = false;
    const r = await run(CH_A);
    expect(r).toEqual({ ok: true, channelId: CH_A, status: "conectado", confirmed: false });
    expect(row("gateway_instances", CH_A).status).toBe("conectado"); expect(row("channels", CH_A).status).toBe("conectado");
    // a Evolution fecha e avisa: webhook com o segredo da empresa -> confirma no gateway -> sincroniza
    state = "close";
    const { POST } = await import("@/app/api/webhooks/gateway/route");
    const res = await POST(new Request("http://localhost/api/webhooks/gateway", { method: "POST", headers: { "content-type": "application/json", "x-naya-gateway-secret": HOOK_SECRET }, body: JSON.stringify({ event: "connection.update", instance: "naya-a", data: { state: "close", statusReason: 401 } }) }));
    await Promise.all(s.pending.splice(0));
    expect(res.status).toBe(200);
    expect(row("gateway_instances", CH_A).status).toBe("desconectado"); expect(row("channels", CH_A).status).toBe("desconectado");
  });
  it("já estava desconectada (o gateway responde 400 e o estado é close): sucesso e banco coerente", async () => {
    state = "close";
    expect(await run(CH_A)).toEqual({ ok: true, channelId: CH_A, status: "desconectado", confirmed: true });
    expect(row("gateway_instances", CH_A).status).toBe("desconectado");
  });
  it("logout ok mas o estado não responde: ok sem confirmação e o banco não é tocado", async () => {
    stateReply = () => null;
    expect(await run(CH_A)).toMatchObject({ ok: true, confirmed: false, status: "conectado" });
    expect(row("gateway_instances", CH_A).status).toBe("conectado");
  });
  it("erro do gateway no logout (HTTP 500, rede, corpo com segredos): gateway_indisponivel, texto fixo, banco intacto e nada vaza", async () => {
    for (const bad of [() => new Response(`boom ${TOKEN} ${BASE}`, { status: 500 }), () => null]) {
      logoutReply = bad; state = "open";
      const r = await run(CH_A);
      expect(r).toMatchObject({ ok: false, code: "gateway_indisponivel", message: "Não foi possível falar com o serviço de conexão do WhatsApp agora. Tente de novo em instantes." });
      expect(Object.keys(r).sort()).toEqual(["code", "message", "ok"]); noLeak(r);
      expect(row("gateway_instances", CH_A).status).toBe("conectado");
    }
  });
  it("falha ao gravar o estado confirmado: falha com texto fixo", async () => {
    h.fail = "gateway_instances:update";
    expect(await run(CH_A)).toMatchObject({ ok: false, code: "falha" });
  });
});

describe("desconectar: acesso e isolamento", () => {
  it("sem login: nao_autenticado, e o gateway nem é chamado", async () => {
    s.user = false;
    expect(await run(CH_A)).toMatchObject({ ok: false, code: "nao_autenticado" }); expect(calls).toHaveLength(0);
  });
  it("sem a permissão configuracoes: sem_permissao; configuracoes e * bastam", async () => {
    s.perms = ["conversas"];
    expect(await run(CH_A)).toMatchObject({ ok: false, code: "sem_permissao" }); expect(calls).toHaveLength(0);
    s.perms = ["*"]; expect((await run(CH_A)).ok).toBe(true);
  });
  it("canal de outra empresa, inexistente, id inválido ou que não é de gateway: nao_encontrado, nada chega ao gateway e nada muda", async () => {
    for (const id of [CH_B, "33333333-3333-4333-8333-333333333333", "nao-e-uuid", "' or 1=1 --", ""]) expect(await run(id), id).toMatchObject({ ok: false, code: "nao_encontrado" });
    row("channels", CH_A).kind = "telegram"; expect(await run(CH_A)).toMatchObject({ ok: false, code: "nao_encontrado" });
    expect(calls).toHaveLength(0); expect(row("gateway_instances", CH_B).status).toBe("conectado");
  });
  it("sem instância: nao_encontrado, e nada chega ao gateway", async () => {
    h.tables.set("gateway_instances", table("gateway_instances").filter((g) => g.channel_id !== CH_A));
    expect(await run(CH_A)).toMatchObject({ ok: false, code: "nao_encontrado" }); expect(calls).toHaveLength(0);
  });
  // Credencial ausente ou ilegível (ex.: cifrada antes da troca da NAYA_SECRET): o logout precisa da credencial, então não há como confirmar nada no gateway. A resposta é
  // um código próprio e honesto ("o aparelho pode continuar conectado"), nada vai ao gateway, nada é gravado e o estado local não é tratado como desconectado.
  it.each([
    ["ausente", () => table("secrets").filter((x) => !(x.owner_id === CH_A && x.name === "bot_token"))],
    ["ilegível (não abre com a chave atual)", () => table("secrets").map((x) => (x.owner_id === CH_A && x.name === "bot_token" ? { ...x, value_enc: "v1.AAAA.BBBB.CCCC" } : x))],
    ["ilegível (abre, mas não é uma credencial)", () => table("secrets").map((x) => (x.owner_id === CH_A && x.name === "bot_token" ? { ...x, value_enc: encrypt("não é json") } : x))],
  ])("credencial %s: credencial_indisponivel, sem chamar o gateway, sem gravar e sem falso sucesso", async (_n, mutate) => {
    h.tables.set("secrets", mutate());
    const before = JSON.stringify([table("channels"), table("gateway_instances"), table("secrets")]);
    const r = await run(CH_A);
    expect(r).toMatchObject({ ok: false, code: "credencial_indisponivel" });
    expect((r as { message: string }).message).toMatch(/pode continuar conectado/);
    expect(Object.keys(r).sort()).toEqual(["code", "message", "ok"]); noLeak(r);
    expect(calls).toHaveLength(0);
    expect(JSON.stringify([table("channels"), table("gateway_instances"), table("secrets")])).toBe(before);
    expect(row("channels", CH_A).status).toBe("conectado"); expect(row("gateway_instances", CH_A).status).toBe("conectado");
  });
  it("credencial indisponível: /status e /qr respondem 409 com o motivo e não chamam o gateway", async () => {
    const qr = await import("@/app/api/gateway/[channelId]/qr/route"), st = await import("@/app/api/gateway/[channelId]/status/route");
    const original = table("secrets");
    for (const [mutate, code] of [
      [() => original.filter((x) => !(x.owner_id === CH_A && x.name === "bot_token")), "credencial_ausente"],
      [() => original.map((x) => (x.owner_id === CH_A && x.name === "bot_token" ? { ...x, value_enc: "v1.AAAA.BBBB.CCCC" } : x)), "credencial_ilegivel"],
    ] as const) {
      h.tables.set("secrets", mutate());
      for (const GET of [qr.GET, st.GET]) {
        const res = await GET(new Request("http://localhost/x"), { params: Promise.resolve({ channelId: CH_A }) });
        expect(res.status).toBe(409); expect(await res.json()).toEqual({ error: "Credencial do gateway indisponível", code });
      }
    }
    expect(calls).toHaveLength(0);
  });
  it("canal de ensaio (ensaio2) é recusado mesmo para quem tem permissão: nada é chamado nem alterado", async () => {
    const r = await run(CH_E);
    expect(r).toMatchObject({ ok: false, code: "canal_de_ensaio" });
    expect(calls).toHaveLength(0); expect(row("gateway_instances", CH_E).status).toBe("conectado"); expect(row("channels", CH_E).status).toBe("conectado");
  });
  it("a action só usa o channel_id: client_id, instance_name, token e URL do formulário são ignorados", async () => {
    const { disconnectWhatsAppGateway } = await import("@/app/c/[slug]/configuracoes/actions");
    const r = await disconnectWhatsAppGateway(form({ channel_id: CH_A, client_id: B, clientId: B, instance_name: "ensaio2", instance: "naya-b", token: "outro-token-0000000000", baseUrl: "http://evil.local" }));
    expect(r).toMatchObject({ ok: true });
    expect(calls).toEqual(["DELETE /instance/logout/naya-a", "GET /instance/connectionState/naya-a"]);
    expect(row("gateway_instances", CH_B).status).toBe("conectado"); expect(row("gateway_instances", CH_E).status).toBe("conectado");
    // sem channel_id (ou com o da outra empresa): nada acontece
    calls.length = 0;
    expect(await disconnectWhatsAppGateway(form({ client_id: A }))).toMatchObject({ ok: false });
    expect(await disconnectWhatsAppGateway(form({ channel_id: CH_B }))).toMatchObject({ ok: false, code: "nao_encontrado" });
    expect(calls).toHaveLength(0);
  });
});

describe("reconectar depois de desconectar", () => {
  it("mesmo canal e mesma instância: /qr pede o QR de novo (connect), instância aguardando_qr e canal desconectado", async () => {
    await run(CH_A);
    expect(row("gateway_instances", CH_A).status).toBe("desconectado");
    calls.length = 0;
    const { GET } = await import("@/app/api/gateway/[channelId]/qr/route");
    const res = await GET(new Request("http://localhost/x"), { params: Promise.resolve({ channelId: CH_A }) });
    const body = await res.json();
    expect(body).toMatchObject({ status: "aguardando_qr", count: 1 }); expect(body.qr).toContain(QR);
    expect(calls).toContain("GET /instance/connect/naya-a");
    expect(row("gateway_instances", CH_A)).toMatchObject({ instance_name: "naya-a", status: "aguardando_qr" }); expect(row("channels", CH_A).status).toBe("desconectado");
    expect(table("channels").filter((c) => c.client_id === A && c.kind === "whatsapp_gateway")).toHaveLength(2); // o de ensaio e o nosso: nada novo
  });
});

describe("número do WhatsApp conectado (sob demanda, do gateway)", () => {
  const phone = async (channelId: string, clientId: string) => (await import("@/lib/gateway/phone")).loadGatewayPhone({ from: builder } as never, { clientId, channelId });
  it("pergunta ao gateway da própria instância e formata; nada é gravado no banco", async () => {
    const before = JSON.stringify([...h.tables.entries()]);
    expect(await phone(CH_A, A)).toBe("+55 11 91234-5678");
    expect(calls).toEqual(["GET /instance/fetchInstances"]);
    expect(JSON.stringify([...h.tables.entries()])).toBe(before);
  });
  it("o gateway não informa, falha ou está fora do ar: null, sem erro e sem log", async () => {
    for (const reply of [() => Response.json([{ name: "naya-a", ownerJid: null }]), () => new Response("x", { status: 500 }), () => null]) {
      infoReply = reply;
      expect(await phone(CH_A, A)).toBeNull();
    }
    expect(logs.every((l) => l.mock.calls.length === 0)).toBe(true);
  });
  it("isolamento: canal de outra empresa, sem credencial ou inexistente não consulta nada", async () => {
    expect(await phone(CH_B, A)).toBeNull(); expect(await phone(CH_A, B)).toBeNull(); expect(await phone("33333333-3333-4333-8333-333333333333", A)).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
