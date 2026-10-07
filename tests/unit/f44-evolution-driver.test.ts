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

describe("evolution-driver: createInstance", () => {
  it("cria com a chave global, o token escolhido e sem pedir QR", async () => {
    const { f, calls } = fake(() => json({ instance: { instanceName: "ensaio2" } }, 201));
    const r = await createInstance({ ...access, adminKey: ADMIN }, f);
    expect(r).toEqual({ ok: true, data: { instance: "ensaio2" } });
    expect(calls[0].url).toBe("http://127.0.0.1:8080/instance/create");
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe(ADMIN);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ instanceName: "ensaio2", token: TOKEN, qrcode: false, integration: "WHATSAPP-BAILEYS" });
  });
  it("recusa nome ou token inválidos sem chamar a rede e erro HTTP não vaza chave nem corpo", async () => {
    const a = fake(() => json({}));
    expect((await createInstance({ ...access, instance: "../x", adminKey: ADMIN }, a.f)).ok).toBe(false);
    expect((await createInstance({ ...access, token: "curto", adminKey: ADMIN }, a.f)).ok).toBe(false);
    expect(a.calls).toHaveLength(0);
    const b = fake(() => json({ message: `segredo ${ADMIN}` }, 403));
    const r = await createInstance({ ...access, adminKey: ADMIN }, b.f);
    expect(r).toEqual({ ok: false, error: "Gateway do WhatsApp: HTTP 403" });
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
