// F44 T5: contrato do GatewayDriver e fronteira da abstração. Sem rede real, sem banco.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GatewayDriver } from "@/lib/gateway/driver";
import { parseGatewayCreds } from "@/lib/gateway/driver";
import { evolutionDriver } from "@/lib/gateway/evolution";
import { getGatewayDriver } from "@/lib/gateway/registry";

const TOKEN = "token-da-instancia-de-teste-0003";
const access = { baseUrl: "http://gateway.interno.test:8080/", instance: "ensaio3", token: TOKEN };
const QR_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const fakeFetch = (h: (url: string) => Response | null) => (async (url: string) => { const r = h(url); if (!r) throw new Error("falha de rede"); return r; }) as unknown as typeof fetch;
const ALL_FAIL = [
  ["rede", () => null], ["HTTP 500", () => reply({ message: `erro ${TOKEN} ${QR_B64} http://gateway.interno.test` }, 500)], ["HTTP 401", () => reply({ message: TOKEN }, 401)],
] as const;

describe("GatewayDriver: contrato (implementação Evolution)", () => {
  const d: GatewayDriver = getGatewayDriver("evolution");

  it("o registry resolve o driver pelo nome gravado em gateway_instances.driver", () => {
    expect(d).toBe(evolutionDriver);
    expect(d.name).toBe("evolution");
    expect(d.idPrefix).toBe("evolution:"); // external_id das mensagens já gravadas
  });

  it("expõe só os métodos do contrato mínimo", () => {
    expect(Object.keys(d).sort()).toEqual(["connect", "connectionInfo", "connectionState", "createInstance", "downloadMedia", "idPrefix", "logout", "name", "pairingCode", "parseWebhook", "profilePicture", "sendPresence", "sendText", "sendVoice", "setWebhook"]);
  });

  it("parseWebhook: mensagem, outro evento, instância ausente e lixo", () => {
    const upsert = { event: "messages.upsert", instance: "ensaio3", data: { key: { id: "ID1", remoteJid: "5511900000001@s.whatsapp.net", fromMe: false }, pushName: "Ana", message: { conversation: "oi" } } };
    const w = d.parseWebhook(upsert);
    expect(w).toMatchObject({ instance: "ensaio3", event: "message", message: { fromMe: false, msg: { externalId: "evolution:ID1", text: "oi", kind: "texto" } } });
    expect(d.parseWebhook({ ...upsert, event: "MESSAGES_UPSERT" }).event).toBe("message");
    // fromMe volta marcado (a regra de gravar como equipe é da ingestão)
    const mine = d.parseWebhook({ ...upsert, data: { ...upsert.data, key: { ...upsert.data.key, fromMe: true } } });
    expect(mine.message?.fromMe).toBe(true);
    expect(d.parseWebhook({ event: "connection.update", instance: "ensaio3", data: {} })).toEqual({ instance: "ensaio3", event: "connection", message: null, connection: { state: "desconhecido", reason: null } });
    expect(d.parseWebhook({ event: "messages.upsert", data: {} })).toMatchObject({ instance: null, message: null });
    for (const lixo of [null, "x", 1, [], {}]) expect(d.parseWebhook(lixo)).toMatchObject({ event: "other", message: null });
  });

  it("sendText e sendVoice devolvem o id com prefixo; credencial inválida não chama a rede", async () => {
    const f = fakeFetch(() => reply({ key: { id: "OUT1" } }));
    expect(await d.sendText(access, "5511900000001", "oi", f)).toEqual({ ok: true, data: { externalId: "evolution:OUT1" } });
    expect(await d.sendVoice(access, "5511900000001", { data: new Uint8Array([1]), mime: "audio/ogg" }, f)).toEqual({ ok: true, data: { externalId: "evolution:OUT1" } });
    const semId = fakeFetch(() => new Response("não é json", { status: 200 }));
    expect(await d.sendText(access, "55", "oi", semId)).toEqual({ ok: true, data: { externalId: null } });
    const never = fakeFetch(() => { throw new Error("não devia chamar"); });
    expect(await d.sendText({ ...access, token: "curto" }, "55", "oi", never)).toEqual({ ok: false, error: "Credencial do gateway inválida" });
    expect(await d.downloadMedia({ ...access, token: "curto" }, "ID", undefined, never)).toBeNull();
  });

  it("sendPresence: rota por conversa com número, presença e duração; credencial inválida e falha não vazam nada", async () => {
    let seen: { url: string; body: unknown } | null = null;
    const f = (async (url: string, init: RequestInit) => { seen = { url, body: JSON.parse(String(init.body)) }; return reply({ presence: "composing" }); }) as unknown as typeof fetch;
    expect(await d.sendPresence(access, "5511900000001", "composing", 8000, f)).toEqual({ ok: true, data: {} });
    expect(seen).toEqual({ url: "http://gateway.interno.test:8080/chat/sendPresence/ensaio3", body: { number: "5511900000001", presence: "composing", delay: 8000 } });
    await d.sendPresence(access, "5511900000001", "paused", 0, f);
    expect(seen!.body).toEqual({ number: "5511900000001", presence: "paused", delay: 0 });
    const never = fakeFetch(() => { throw new Error("não devia chamar"); });
    expect(await d.sendPresence({ ...access, token: "curto" }, "55", "recording", 1000, never)).toEqual({ ok: false, error: "Credencial do gateway inválida" });
    for (const [, h] of ALL_FAIL) {
      const r = await d.sendPresence(access, "55", "composing", 1000, fakeFetch(h));
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toContain(TOKEN);
    }
  });

  it("sendVoice recusa formato e tamanho sem chamar a rede (limite de 10 MB)", async () => {
    const never = fakeFetch(() => { throw new Error("não devia chamar"); });
    expect((await d.sendVoice(access, "55", { data: new Uint8Array([1]), mime: "audio/wav" }, never)).ok).toBe(false);
    expect((await d.sendVoice(access, "55", { data: new Uint8Array(0), mime: "audio/ogg" }, never)).ok).toBe(false);
    expect((await d.sendVoice(access, "55", { data: new Uint8Array(10 * 1024 * 1024 + 1), mime: "audio/ogg" }, never)).ok).toBe(false);
  });

  it.each(ALL_FAIL)("falha de %s: nenhum método vaza token, URL, corpo nem QR", async (_n, h) => {
    const f = fakeFetch(h);
    const results = [
      await d.sendText(access, "55", "oi", f), await d.sendVoice(access, "55", { data: new Uint8Array([1]), mime: "audio/ogg" }, f),
      await d.connect(access, f), await d.connectionState(access, f), await d.createInstance({ ...access, adminKey: "chave-admin-de-teste-000001" }, f),
      await d.logout(access, f), await d.connectionInfo(access, f),
      await d.setWebhook(access, { url: "https://app.naya.test/api/webhooks/gateway", secret: "segredo-do-webhook-com-24-ou-mais", events: ["message"] }, f),
    ];
    for (const r of results) {
      expect(r.ok).toBe(false);
      const text = JSON.stringify(r);
      for (const secret of [TOKEN, QR_B64, "gateway.interno", "chave-admin"]) expect(text).not.toContain(secret);
    }
    expect(await d.downloadMedia(access, "ID", undefined, f)).toBeNull();
  });

  it("connect entrega o QR só no resultado e connectionState traduz o estado", async () => {
    const r = await d.connect(access, fakeFetch(() => reply({ base64: `data:image/png;base64,${QR_B64}` })));
    expect(r).toEqual({ ok: true, data: { status: "waiting_qr", qr: `data:image/png;base64,${QR_B64}` } });
    expect(await d.connect(access, fakeFetch(() => reply({ base64: QR_B64, count: 4 })))).toMatchObject({ ok: true, data: { status: "waiting_qr", count: 4 } });
    expect(await d.connect(access, fakeFetch(() => reply({ instance: { state: "open" } })))).toEqual({ ok: true, data: { status: "connected" } });
    expect(await d.connectionState(access, fakeFetch(() => reply({ instance: { state: "open" } })))).toEqual({ ok: true, data: { state: "conectado" } });
  });

  it("parseGatewayCreds mora no contrato e valida o JSON do segredo", () => {
    expect(parseGatewayCreds(JSON.stringify(access))?.baseUrl).toBe("http://gateway.interno.test:8080");
    for (const ruim of [null, "", "{}", JSON.stringify({ ...access, token: "curto" }), JSON.stringify({ ...access, instance: "a b" }), JSON.stringify({ ...access, baseUrl: "ftp://x" })]) expect(parseGatewayCreds(ruim)).toBeNull();
  });
});

describe("GatewayDriver: fronteira (nada da Evolution fora do driver)", () => {
  const root = join(process.cwd(), "src");
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : []; });
  const rel = (p: string) => p.slice(root.length + 1);
  const importsOf = (p: string) => [...readFileSync(p, "utf8").matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
  const EVOLUTION_MODULES = /gateway\/evolution(-parser)?$/;

  it("só o registry do driver (e a rota antiga de ensaio) importam a implementação da Evolution", () => {
    const allowed = new Set(["lib/gateway/registry.ts", "lib/gateway/evolution.ts", "app/api/webhooks/gateway-ensaio/[channelId]/route.ts"]);
    const bad = files(root).filter((p) => !allowed.has(rel(p)) && importsOf(p).some((i) => EVOLUTION_MODULES.test(i)));
    expect(bad.map(rel)).toEqual([]);
  });

  it("o núcleo, a ingestão e as rotas de webhook e QR não citam a Evolution", () => {
    const watched = ["lib/core.ts", "lib/core-rules.ts", "lib/gateway/ingest.ts", "app/api/webhooks/gateway/route.ts", "app/api/gateway/[channelId]/qr/route.ts", "app/api/gateway/[channelId]/status/route.ts", "lib/gateway/channel-access.ts", "lib/channels/adapter.ts"];
    for (const f of watched) {
      const code = readFileSync(join(root, f), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n").replace(/\s\/\/ .*$/gm, "").replaceAll('getGatewayDriver("evolution")', "getGatewayDriver()"); // o nome do driver só entra pelo registry
      expect(code, f).not.toMatch(/evolution|messages\.upsert/i);
    }
  });

  it("o adaptador fino não tem HTTP nem rotas do gateway", () => {
    const code = readFileSync(join(root, "lib/channels/whatsapp-gateway.ts"), "utf8");
    expect(code).not.toMatch(/fetch\(|\/message\/|\/chat\/|apikey/);
  });
});
