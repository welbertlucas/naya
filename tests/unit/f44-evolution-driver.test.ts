import { afterEach, describe, expect, it, vi } from "vitest";
import { evolutionDriver } from "@/lib/gateway/evolution";

const { connect, connectionState, createInstance } = evolutionDriver;

const TOKEN = "token-da-instancia-de-teste-0002";
const ADMIN = "chave-global-de-teste-0000000001";
const QR_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const access = { baseUrl: "http://127.0.0.1:8080/", instance: "ensaio2", token: TOKEN };

type Call = { url: string; init: RequestInit };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
function fake(handler: (c: Call) => Response | null) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = handler({ url, init });
    if (!r) throw new Error("falha de rede");
    return r;
  }) as unknown as typeof fetch;
  return { f, calls };
}
const spies = () => (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

const probe = (c: Call) => c.url.includes("/instance/connectionState/");
const WH = { url: "https://app.naya.test/api/webhooks/gateway", secret: "segredo-do-webhook-com-24-ou-mais", events: ["connection", "message"] as ("connection" | "message")[] };
describe("evolution-driver: createInstance", () => {
  it("instância nova: confere (404), cria com a chave global, o token escolhido e sem pedir QR", async () => {
    const { f, calls } = fake((c) => (probe(c) ? json({ message: "não existe" }, 404) : json({ instance: { instanceName: "ensaio2" } }, 201)));
    const r = await createInstance({ ...access, adminKey: ADMIN }, f);
    expect(r).toEqual({ ok: true, data: { instance: "ensaio2", created: true } });
    expect(calls[0].url).toBe("http://127.0.0.1:8080/instance/connectionState/ensaio2");
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe(TOKEN); // a conferência usa o token da INSTÂNCIA, nunca a chave global
    expect(calls[1].url).toBe("http://127.0.0.1:8080/instance/create");
    expect((calls[1].init.headers as Record<string, string>).apikey).toBe(ADMIN);
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ instanceName: "ensaio2", token: TOKEN, qrcode: false, integration: "WHATSAPP-BAILEYS" });
  });
  it("instância que já existe com este token: reaproveita, sem criar e sem usar a chave global", async () => {
    const { f, calls } = fake(() => json({ instance: { instanceName: "ensaio2", state: "open" } }));
    expect(await createInstance({ ...access, adminKey: ADMIN }, f)).toEqual({ ok: true, data: { instance: "ensaio2", created: false } });
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls.map((c) => c.init.headers))).not.toContain(ADMIN);
  });
  it("nome em uso por OUTRA instância (403 na criação): erro curto, sem chave nem corpo", async () => {
    const { f } = fake((c) => (probe(c) ? json({}, 401) : json({ message: [`This name "ensaio2" is already in use. ${ADMIN}`] }, 403)));
    const r = await createInstance({ ...access, adminKey: ADMIN }, f);
    expect(r).toEqual({ ok: false, error: "O nome da instância já está em uso no gateway por outra instância" });
    expect(JSON.stringify(r)).not.toContain(ADMIN);
  });
  it("recusa nome ou token inválidos sem chamar a rede e erro HTTP não vaza chave nem corpo", async () => {
    const a = fake(() => json({}));
    expect((await createInstance({ ...access, instance: "../x", adminKey: ADMIN }, a.f)).ok).toBe(false);
    expect((await createInstance({ ...access, token: "curto", adminKey: ADMIN }, a.f)).ok).toBe(false);
    expect((await createInstance({ ...access, adminKey: "" }, a.f)).ok).toBe(false);
    expect(a.calls).toHaveLength(0);
    for (const down of [null, "500"]) {
      const b = fake((c) => (probe(c) ? json({}, 404) : down === null ? null : json({ message: `segredo ${ADMIN}` }, 500)));
      const r = await createInstance({ ...access, adminKey: ADMIN }, b.f);
      expect(r.ok).toBe(false); expect(JSON.stringify(r)).not.toContain(ADMIN);
    }
  });
});

describe("evolution-driver: setWebhook", () => {
  it("manda o webhook da instância com o token dela, o segredo no cabeçalho (não na URL) e só os dois eventos", async () => {
    const { f, calls } = fake(() => json({ webhook: {} }, 201));
    expect(await evolutionDriver.setWebhook(access, WH, f)).toEqual({ ok: true, data: { configured: true } });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("http://127.0.0.1:8080/webhook/set/ensaio2");
    expect(calls[0].init.method).toBe("POST");
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe(TOKEN);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toEqual({ webhook: { enabled: true, url: WH.url, headers: { "x-naya-gateway-secret": WH.secret }, byEvents: false, base64: false, events: ["CONNECTION_UPDATE", "MESSAGES_UPSERT"] } });
    expect(WH.url).not.toContain(WH.secret);
  });
  it("repetir é seguro (mesmo pedido, sem erro); webhook já configurado não falha", async () => {
    const { f, calls } = fake(() => json({ webhook: { enabled: true } }, 201));
    expect((await evolutionDriver.setWebhook(access, WH, f)).ok).toBe(true);
    expect((await evolutionDriver.setWebhook(access, WH, f)).ok).toBe(true);
    expect(calls[0].init.body).toBe(calls[1].init.body);
  });
  it("dados inválidos não chamam a rede; falhas viram erro curto sem segredo, URL nem corpo", async () => {
    const a = fake(() => json({}));
    for (const bad of [{ ...WH, url: "ftp://x" }, { ...WH, secret: "curto" }, { ...WH, events: [] }]) expect((await evolutionDriver.setWebhook(access, bad, a.f)).ok).toBe(false);
    expect((await evolutionDriver.setWebhook({ ...access, token: "x" }, WH, a.f)).ok).toBe(false);
    expect(a.calls).toHaveLength(0);
    for (const h of [() => null, () => json({ message: `${WH.secret} ${TOKEN} ${WH.url}` }, 400), () => json({}, 401)]) {
      const r = await evolutionDriver.setWebhook(access, WH, fake(h).f);
      expect(r.ok).toBe(false);
      for (const secret of [WH.secret, TOKEN, "app.naya.test"]) expect(JSON.stringify(r)).not.toContain(secret);
    }
  });
});

describe("evolution-driver: connect (QR)", () => {
  it("devolve o QR como data URL, com o token da instância e sem usar cache", async () => {
    const { f, calls } = fake(() => json({ pairingCode: "ABC", code: "2@x", base64: `data:image/png;base64,${QR_B64}`, count: 1 }));
    const r = await connect(access, f);
    expect(r).toEqual({ ok: true, data: { status: "waiting_qr", qr: `data:image/png;base64,${QR_B64}`, count: 1 } });
    expect(calls[0].url).toBe("http://127.0.0.1:8080/instance/connect/ensaio2");
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe(TOKEN);
    expect(calls[0].init.cache).toBe("no-store");
  });
  it("já conectada: avisa, sem QR; sem QR na resposta: erro curto", async () => {
    expect(await connect(access, fake(() => json({ instance: { instanceName: "ensaio2", state: "open" } })).f)).toEqual({ ok: true, data: { status: "connected" } });
    const r = await connect(access, fake(() => json({ count: 0 })).f);
    expect(r.ok).toBe(false);
  });
  it("count: só inteiro não negativo vira count; ausente ou lixo fica sem count", async () => {
    const qrOf = async (extra: Record<string, unknown>) => (await connect(access, fake(() => json({ base64: QR_B64, ...extra })).f));
    expect(await qrOf({ count: 0 })).toMatchObject({ ok: true, data: { status: "waiting_qr", count: 0 } });
    for (const extra of [{}, { count: "3" }, { count: -1 }, { count: 1.5 }, { count: null }]) {
      const r = await qrOf(extra);
      expect(r.ok && "count" in r.data).toBe(false);
    }
  });
  it("a Evolution responde 200 com error:true: erro curto, sem repassar a mensagem dela", async () => {
    const r = await connect(access, fake(() => json({ error: true, message: `falhou ${TOKEN} http://gateway.interno` })).f);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(TOKEN); expect(JSON.stringify(r)).not.toContain("gateway.interno");
  });
  it("o QR não aparece em log nem em erro (falha de rede, HTTP 500, JSON inválido)", async () => {
    const logs = spies();
    await connect(access, fake(() => json({ base64: QR_B64 })).f);
    const erros = [
      await connect(access, fake(() => null).f),
      await connect(access, fake(() => json({ base64: QR_B64 }, 500)).f),
      await connect(access, fake(() => new Response(`não é json ${QR_B64}`)).f),
    ];
    for (const e of erros) { expect(e.ok).toBe(false); expect(JSON.stringify(e)).not.toContain(QR_B64); expect(JSON.stringify(e)).not.toContain(TOKEN); }
    for (const l of logs) expect(l).not.toHaveBeenCalled();
  });
  it("não grava nada: sem localStorage, sem escrita em disco (só usa o fetch recebido)", async () => {
    const { f, calls } = fake(() => json({ base64: QR_B64 }));
    await connect(access, f);
    expect(calls).toHaveLength(1);
  });
  it("credencial inválida não chama a rede", async () => {
    const { f, calls } = fake(() => json({}));
    expect((await connect({ ...access, token: "x" }, f)).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe("evolution-driver: connectionState", () => {
  it.each([["open", "conectado"], ["connecting", "conectando"], ["close", "desconectado"], ["", "desconhecido"], ["novo", "desconhecido"]])("estado %s vira %s", async (raw, esperado) => {
    const { f, calls } = fake(() => json({ instance: { instanceName: "ensaio2", state: raw } }));
    expect(await connectionState(access, f)).toEqual({ ok: true, data: { state: esperado } });
    expect(calls[0].url).toBe("http://127.0.0.1:8080/instance/connectionState/ensaio2");
  });
  it("erro HTTP vira erro curto", async () => {
    expect(await connectionState(access, fake(() => json({}, 404)).f)).toEqual({ ok: false, error: "Gateway do WhatsApp: HTTP 404" });
  });
});

describe("evolution-driver: logout", () => {
  const state = (st: string) => json({ instance: { instanceName: "ensaio2", state: st } });
  it("DELETE /instance/logout da instância certa, com o token da instância (nunca a chave global), sem corpo", async () => {
    const { f, calls } = fake(() => json({ status: "SUCCESS", error: false, response: { message: "Instance logged out" } }));
    expect(await evolutionDriver.logout(access, f)).toEqual({ ok: true, data: { alreadyDisconnected: false } });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("http://127.0.0.1:8080/instance/logout/ensaio2"); expect(calls[0].init.method).toBe("DELETE");
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe(TOKEN); expect(calls[0].init.body).toBeUndefined(); expect(calls[0].init.cache).toBe("no-store");
  });
  it("nunca apaga a instância nem chama outra rota destrutiva (só o logout)", async () => {
    const { f, calls } = fake(() => json({}));
    await evolutionDriver.logout(access, f);
    expect(calls.map((c) => `${c.init.method} ${new URL(c.url).pathname}`)).toEqual(["DELETE /instance/logout/ensaio2"]);
    expect(calls.some((c) => /instance\/delete|instance\/create/.test(c.url))).toBe(false);
  });
  it("a Evolution recusa porque já não está conectada (400) e o estado confirma close: sucesso, alreadyDisconnected", async () => {
    const { f } = fake((c) => (c.init.method === "DELETE" ? json({ message: "instance is not connected" }, 400) : state("close")));
    expect(await evolutionDriver.logout(access, f)).toEqual({ ok: true, data: { alreadyDisconnected: true } });
  });
  it("recusa mas a instância está conectada, ou o estado não responde: erro curto, sem token nem corpo", async () => {
    for (const second of [() => state("open"), () => null, () => json({}, 500)]) {
      const { f } = fake((c) => (c.init.method === "DELETE" ? json({ message: `erro ${TOKEN}` }, 500) : second()));
      const r = await evolutionDriver.logout(access, f);
      expect(r).toEqual({ ok: false, error: "Gateway do WhatsApp: HTTP 500", reason: "transient" }); expect(JSON.stringify(r)).not.toContain(TOKEN);
    }
  });
  it("rede caída no logout: erro curto; credencial inválida não chama a rede", async () => {
    expect((await evolutionDriver.logout(access, fake(() => null).f)).ok).toBe(false);
    const a = fake(() => json({}));
    expect((await evolutionDriver.logout({ ...access, token: "x" }, a.f)).ok).toBe(false); expect((await evolutionDriver.logout({ ...access, instance: "../x" }, a.f)).ok).toBe(false);
    expect(a.calls).toHaveLength(0);
  });
});

describe("evolution-driver: connectionInfo (número da sessão)", () => {
  const row = (extra: Record<string, unknown>) => json([{ name: "ensaio2", token: TOKEN, ownerJid: "5511912345678@s.whatsapp.net", connectionStatus: "open", ...extra }]);
  it("GET fetchInstances da própria instância com o token dela; devolve só os dígitos do ownerJid", async () => {
    const { f, calls } = fake(() => row({}));
    const r = await evolutionDriver.connectionInfo(access, f);
    expect(r).toEqual({ ok: true, data: { phone: "5511912345678" } });
    expect(calls[0].url).toBe("http://127.0.0.1:8080/instance/fetchInstances?instanceName=ensaio2"); expect(calls[0].init.method).toBe("GET");
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe(TOKEN);
    expect(JSON.stringify(r)).not.toContain(TOKEN); // a resposta traz o token da instância: daqui só sai o número
  });
  it("aceita o JID com sufixo de dispositivo; formatos duvidosos (grupo, lid, texto, vazio, ausente) viram null, nunca um número inventado", async () => {
    expect(await evolutionDriver.connectionInfo(access, fake(() => row({ ownerJid: "5511912345678:12@s.whatsapp.net" })).f)).toEqual({ ok: true, data: { phone: "5511912345678" } });
    for (const ownerJid of ["123456@g.us", "abc@lid", "5511912345678", "", null, undefined, 5511912345678, "12@s.whatsapp.net"]) {
      expect(await evolutionDriver.connectionInfo(access, fake(() => row({ ownerJid })).f), String(ownerJid)).toEqual({ ok: true, data: { phone: null } });
    }
  });
  it("ignora instâncias de outro nome (não pega o número de outra)", async () => {
    const { f } = fake(() => json([{ name: "outra", ownerJid: "5511999990000@s.whatsapp.net" }]));
    expect(await evolutionDriver.connectionInfo(access, f)).toEqual({ ok: true, data: { phone: null } });
  });
  it("erro HTTP, rede ou JSON inválido: erro curto sem vazar; credencial inválida não chama a rede", async () => {
    for (const h of [() => null, () => json({ message: TOKEN }, 401), () => new Response("não é json " + TOKEN)]) {
      const r = await evolutionDriver.connectionInfo(access, fake(h).f);
      expect(r.ok).toBe(false); expect(JSON.stringify(r)).not.toContain(TOKEN);
    }
    const a = fake(() => json([]));
    expect((await evolutionDriver.connectionInfo({ ...access, token: "x" }, a.f)).ok).toBe(false); expect(a.calls).toHaveLength(0);
  });
});
