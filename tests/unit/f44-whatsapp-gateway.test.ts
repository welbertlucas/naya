import { afterEach, describe, expect, it, vi } from "vitest";
import { parseGatewayCreds, whatsappGateway } from "@/lib/channels/whatsapp-gateway";
import { ADAPTERS } from "@/lib/channels/registry";

const TOKEN = "token-da-instancia-de-teste-0001";
const creds = JSON.stringify({ baseUrl: "http://127.0.0.1:8080/", instance: "ensaio1", token: TOKEN });
const auth = { token: creds, account: "ensaio-ensaio1" };

type Call = { url: string; init: RequestInit };
function stubFetch(handler: (c: Call) => Response | null) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = handler({ url, init });
    if (!r) throw new Error("falha de rede");
    return r;
  }));
  return calls;
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
afterEach(() => vi.unstubAllGlobals());

describe("whatsapp_gateway: registro e credencial", () => {
  it("está no registro com o mesmo tipo, sem janela de 24h nem botões", () => {
    expect(ADAPTERS.whatsapp_gateway).toBe(whatsappGateway);
    expect(whatsappGateway.kind).toBe("whatsapp_gateway");
    expect(whatsappGateway.capabilities).toEqual({ maxText: 4096, buttons: false, audio: false });
  });
  it("credencial: JSON com endereço http(s), instância e token; o resto é recusado", () => {
    expect(parseGatewayCreds(creds)).toEqual({ baseUrl: "http://127.0.0.1:8080", instance: "ensaio1", token: TOKEN });
    for (const bad of [null, "", "x", "{}", JSON.stringify({ baseUrl: "ftp://x", instance: "a", token: TOKEN }),
      JSON.stringify({ baseUrl: "http://x", instance: "a b", token: TOKEN }), JSON.stringify({ baseUrl: "http://x", instance: "a", token: "curto" })]) {
      expect(parseGatewayCreds(bad)).toBeNull();
    }
  });
});

describe("whatsapp_gateway: envio", () => {
  it("texto: POST /message/sendText/<instância> com o token da instância e o número do chat; devolve o id com o nome do gateway", async () => {
    const calls = stubFetch(() => json({ key: { id: "ABC123" } }, 201));
    const r = await whatsappGateway.send(auth, "5511900000001", { text: "olá" });
    expect(r).toEqual({ ok: true, externalId: "evolution:ABC123" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("http://127.0.0.1:8080/message/sendText/ensaio1");
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe(TOKEN);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ number: "5511900000001", text: "olá" });
  });
  it("texto longo é dividido em pedaços de até 4096 caracteres; o id é o do primeiro", async () => {
    let n = 0;
    const calls = stubFetch(() => json({ key: { id: `ID${++n}` } }, 201));
    const r = await whatsappGateway.send(auth, "5511900000001", { text: `${"a".repeat(4000)} ${"b".repeat(4000)}` });
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const c of calls) expect(JSON.parse(String(c.init.body)).text.length).toBeLessThanOrEqual(4096);
    expect(r).toEqual({ ok: true, externalId: "evolution:ID1" });
  });
  it("áudio de saída ainda não existe: o texto sai normalmente; só áudio sem texto não envia nada e não falha", async () => {
    const calls = stubFetch(() => json({ key: { id: "A" } }, 201));
    const audio = { data: new Uint8Array([1]), mime: "audio/ogg", filename: "naya.ogg" };
    expect(await whatsappGateway.send(auth, "55", { text: "oi", audio })).toMatchObject({ ok: true });
    expect(calls).toHaveLength(1);
    expect(await whatsappGateway.send(auth, "55", { text: "", audio })).toEqual({ ok: true, externalId: null });
    expect(calls).toHaveLength(1);
  });
  it("imagem vai como link no fim do texto", async () => {
    const calls = stubFetch(() => json({ key: { id: "A" } }, 201));
    await whatsappGateway.send(auth, "55", { text: "veja", imageUrl: "https://exemplo.test/a.png" });
    expect(JSON.parse(String(calls[0].init.body)).text).toBe("veja\n\nhttps://exemplo.test/a.png");
  });
  it("falha do gateway ou da rede volta só com o código HTTP: sem token, sem endereço, sem texto do cliente", async () => {
    stubFetch(() => json({ message: `erro com ${TOKEN} http://127.0.0.1:8080 segredo do cliente` }, 401));
    const r = await whatsappGateway.send(auth, "55", { text: "segredo do cliente" });
    expect(r).toEqual({ ok: false, error: "Gateway do WhatsApp: HTTP 401" });
    stubFetch(() => null);
    const r2 = await whatsappGateway.send(auth, "55", { text: "x" });
    expect(r2).toEqual({ ok: false, error: "O gateway do WhatsApp não respondeu" });
    for (const r3 of [r, r2]) expect(JSON.stringify(r3)).not.toMatch(new RegExp(`${TOKEN}|127\\.0\\.0\\.1|segredo`));
  });
  it("credencial inválida: não chama a rede", async () => {
    const calls = stubFetch(() => json({}));
    expect(await whatsappGateway.send({ token: "lixo", account: null }, "55", { text: "x" })).toEqual({ ok: false, error: "Canal do WhatsApp sem credencial válida" });
    expect(calls).toHaveLength(0);
  });
});

describe("whatsapp_gateway: envio para @lid", () => {
  it("o destino vai exatamente como veio (nunca vira telefone inventado) e, se o gateway recusar, falha uma vez só, sem nova tentativa", async () => {
    const calls = stubFetch(() => json({ message: "not found" }, 400));
    const r = await whatsappGateway.send(auth, "100000000000003@lid", { text: "olá" });
    expect(r).toEqual({ ok: false, error: "Gateway do WhatsApp: HTTP 400" });
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String(calls[0].init.body)).number).toBe("100000000000003@lid");
  });
});

describe("whatsapp_gateway: mídia recebida", () => {
  it("baixa pelo id da mensagem, tira o prefixo data: e devolve bytes e tipo sem parâmetros", async () => {
    const calls = stubFetch(() => json({ base64: `data:audio/ogg;base64,${Buffer.from("abc").toString("base64")}`, mimetype: "audio/ogg; codecs=opus" }));
    const r = await whatsappGateway.download!(auth, "ID0004");
    expect(r?.mime).toBe("audio/ogg");
    expect(Buffer.from(r!.data).toString()).toBe("abc");
    expect(calls[0].url).toBe("http://127.0.0.1:8080/chat/getBase64FromMediaMessage/ensaio1");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ message: { key: { id: "ID0004" } } });
  });
  it("resposta enorme: a leitura PARA no limite, sem carregar o arquivo inteiro", async () => {
    let lidos = 0;
    const corpo = new ReadableStream<Uint8Array>({ pull(c) { lidos++; if (lidos > 200) { c.close(); return; } c.enqueue(new Uint8Array(1024 * 1024)); } });
    stubFetch(() => new Response(corpo, { status: 200 }));
    expect(await whatsappGateway.download!(auth, "ID")).toBeNull();
    expect(lidos).toBeLessThan(30); // o limite é ~13,5 MB: nunca chega perto dos 200 MB que o gateway ainda tinha para mandar
    stubFetch(() => new Response("{}", { status: 200, headers: { "content-length": "999999999" } }));
    expect(await whatsappGateway.download!(auth, "ID")).toBeNull();
  });
  it("erro, resposta vazia, arquivo grande demais e credencial inválida: null", async () => {
    stubFetch(() => json({ error: "x" }, 404));
    expect(await whatsappGateway.download!(auth, "ID")).toBeNull();
    stubFetch(() => json({}));
    expect(await whatsappGateway.download!(auth, "ID")).toBeNull();
    stubFetch(() => json({ base64: "A".repeat(15 * 1024 * 1024) }));
    expect(await whatsappGateway.download!(auth, "ID")).toBeNull();
    expect(await whatsappGateway.download!({ token: "x", account: null }, "ID")).toBeNull();
  });
});
