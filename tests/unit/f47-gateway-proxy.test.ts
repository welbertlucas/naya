// Proxy do gateway (F47): lista de permissões na frente da Evolution. Tudo em loopback, com uma Evolution FALSA (servidor local na porta que o sistema escolher).
// Nenhuma chave, sessão, instância ou mensagem real; nenhum túnel; nenhuma rede além de 127.0.0.1.
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { evolutionDriver } from "@/lib/gateway/evolution";
import { createGatewayProxy, parseUpstream } from "../../scripts/gateway-proxy/proxy.mjs";
import { ROUTES, resolveRoute } from "../../scripts/gateway-proxy/rules.mjs";

const INST = "naya-b07b2517-7166-4475-8923-0ca96f30fd39-5e29202b";
const OTHER = "naya-outra-empresa-0000";
const KEY = "k".repeat(24) + "0123456789abcdef01234567"; // 48 caracteres, formato do token da instância
const WEBHOOK_ORIGIN = "https://app.naya.test";
const SECRET_VALUE = "segredo-do-webhook-com-24-ou-mais";

type Seen = { method: string; url: string; headers: http.IncomingHttpHeaders; body: string };
type Handler = (req: http.IncomingMessage, res: http.ServerResponse, seen: Seen) => void;
const json = (res: http.ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", ...extra });
  res.end(text);
};

const open: http.Server[] = [];
const listen = (s: http.Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => { open.push(s); r((s.address() as net.AddressInfo).port); }));
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => new Promise<void>((r) => { s.closeAllConnections?.(); s.close(() => r()); })));
});

async function fakeEvolution(handler: Handler) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => { const s = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") }; seen.push(s); handler(req, res, s); });
  });
  return { port: await listen(server), seen, server };
}

type ProxyOpts = Record<string, unknown>;
async function start(handler: Handler, opts: ProxyOpts = {}) {
  const up = await fakeEvolution(handler);
  const logs: string[] = [];
  const proxy = createGatewayProxy({ upstream: { host: "127.0.0.1", port: up.port }, instances: [INST], log: (l: string) => logs.push(l), timeoutCapMs: 600, ...opts });
  const port = await listen(proxy);
  return { port, up, logs, seen: up.seen };
}

type Res = { status: number; headers: http.IncomingHttpHeaders; body: string };
function raw(port: number, method: string, target: string, o: { headers?: Record<string, string>; body?: string | Buffer; auth?: boolean } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(o.auth === false ? {} : { apikey: KEY }), ...(o.body !== undefined && !o.headers?.["content-type"] ? { "content-type": "application/json" } : {}), ...o.headers };
    const req = http.request({ host: "127.0.0.1", port, method, path: target, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(o.body);
  });
}
// Bytes crus (para alvos que o http.request do Node nem deixa montar: espaço, tabulação, forma absoluta...).
function socketRaw(port: number, requestLine: string): Promise<string> {
  return new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1", () => s.write(`${requestLine}\r\nHost: 127.0.0.1\r\napikey: ${KEY}\r\nConnection: close\r\n\r\n`));
    let out = "";
    s.on("data", (d) => (out += d.toString("latin1")));
    s.on("close", () => resolve(out));
    s.on("error", () => resolve(out));
    setTimeout(() => s.destroy(), 1500);
  });
}
const statusOf = (rawResponse: string) => Number(/^HTTP\/1\.1 (\d{3})/.exec(rawResponse)?.[1] ?? 0);

const okJson: Handler = (_q, res) => json(res, 200, { ok: true });
const NUMBER = "5511999990000";
const CALLS: { name: string; method: string; target: string; body?: unknown; expectedUrl: string }[] = [
  { name: "connectionState", method: "GET", target: `/instance/connectionState/${INST}`, expectedUrl: `/instance/connectionState/${INST}` },
  { name: "connect (QR)", method: "GET", target: `/instance/connect/${INST}`, expectedUrl: `/instance/connect/${INST}` },
  { name: "logout", method: "DELETE", target: `/instance/logout/${INST}`, expectedUrl: `/instance/logout/${INST}` },
  { name: "fetchInstances da própria instância", method: "GET", target: `/instance/fetchInstances?instanceName=${INST}`, expectedUrl: `/instance/fetchInstances?instanceName=${INST}` },
  { name: "sendText", method: "POST", target: `/message/sendText/${INST}`, body: { number: NUMBER, text: "Olá! Tudo bem? 💜" }, expectedUrl: `/message/sendText/${INST}` },
  { name: "sendWhatsAppAudio", method: "POST", target: `/message/sendWhatsAppAudio/${INST}`, body: { number: NUMBER, audio: Buffer.from("áudio de teste ".repeat(5)).toString("base64") }, expectedUrl: `/message/sendWhatsAppAudio/${INST}` },
  { name: "sendPresence", method: "POST", target: `/chat/sendPresence/${INST}`, body: { number: NUMBER, presence: "composing", delay: 3000 }, expectedUrl: `/chat/sendPresence/${INST}` },
  { name: "fetchProfilePictureUrl", method: "POST", target: `/chat/fetchProfilePictureUrl/${INST}`, body: { number: "123456789012@lid" }, expectedUrl: `/chat/fetchProfilePictureUrl/${INST}` },
  { name: "getBase64FromMediaMessage", method: "POST", target: `/chat/getBase64FromMediaMessage/${INST}`, body: { message: { key: { id: "3EB0ABC", remoteJid: `${NUMBER}@s.whatsapp.net`, fromMe: false }, message: { audioMessage: { url: "https://mmg.whatsapp.net/x", mediaKey: "abc", seconds: 3, ptt: true } } } }, expectedUrl: `/chat/getBase64FromMediaMessage/${INST}` },
];

describe("proxy do gateway: o que passa (cada rota que a Naya usa)", () => {
  for (const c of CALLS) {
    it(`${c.name}: encaminha método, caminho e corpo refeito, só com a chave; devolve status e JSON`, async () => {
      const p = await start((_q, res) => json(res, 200, { resposta: c.name }));
      const r = await raw(p.port, c.method, c.target, { body: c.body === undefined ? undefined : JSON.stringify(c.body) });
      expect(r.status).toBe(200);
      expect(JSON.parse(r.body)).toEqual({ resposta: c.name });
      expect(r.headers["content-type"]).toMatch(/^application\/json/);
      expect(p.seen).toHaveLength(1);
      expect(p.seen[0].method).toBe(c.method);
      expect(p.seen[0].url).toBe(c.expectedUrl);
      expect(p.seen[0].headers.apikey).toBe(KEY);
      if (c.body !== undefined) expect(JSON.parse(p.seen[0].body)).toEqual(c.body);
      else expect(p.seen[0].body).toBe("");
    });
  }

  it("preserva os códigos de erro que a Naya trata (400 do logout, 404 da instância, 429) sem repassar o corpo da Evolution", async () => {
    for (const status of [400, 401, 403, 404, 429, 500, 503]) {
      const p = await start((_q, res) => json(res, status, { message: "detalhe interno da Evolution com segredo-123" }));
      const r = await raw(p.port, "GET", `/instance/connectionState/${INST}`);
      expect(r.status).toBe(status);
      expect(r.body).not.toContain("segredo-123");
      expect(JSON.parse(r.body)).toEqual({ error: `gateway_http_${status}` });
    }
  });
});

describe("proxy do gateway: o que NÃO passa", () => {
  const BLOCKED: [string, string, string][] = [
    ["raiz", "GET", "/"], ["manager", "GET", "/manager"], ["manager com barra", "GET", "/manager/"], ["criar instância", "POST", "/instance/create"],
    ["criar instância (nome)", "POST", `/instance/create/${INST}`], ["listar todas as instâncias", "GET", "/instance/fetchInstances"],
    ["fetchInstances de outra instância", "GET", `/instance/fetchInstances?instanceName=${OTHER}`], ["fetchInstances com parâmetro a mais", "GET", `/instance/fetchInstances?instanceName=${INST}&x=1`],
    ["apagar instância", "DELETE", `/instance/delete/${INST}`], ["reiniciar", "POST", `/instance/restart/${INST}`], ["alterar presença global", "POST", `/instance/setPresence/${INST}`],
    ["enviar mídia", "POST", `/message/sendMedia/${INST}`], ["enviar para grupo/lista", "POST", `/message/sendList/${INST}`], ["apagar mensagem para todos", "DELETE", `/chat/deleteMessageForEveryone/${INST}`],
    ["buscar mensagens", "POST", `/chat/findMessages/${INST}`], ["buscar contatos", "POST", `/chat/findContacts/${INST}`], ["configurações", "POST", `/settings/set/${INST}`],
    ["webhook (leitura)", "GET", `/webhook/find/${INST}`], ["webhook (escrita) sem a liberação", "POST", `/webhook/set/${INST}`], ["proxy da Evolution", "POST", `/proxy/set/${INST}`],
    ["chatwoot", "POST", `/chatwoot/set/${INST}`], ["grupos", "GET", `/group/fetchAllGroups/${INST}`], ["rota inexistente", "GET", "/qualquer/coisa"],
    ["instância não liberada (estado)", "GET", `/instance/connectionState/${OTHER}`], ["instância não liberada (envio)", "POST", `/message/sendText/${OTHER}`],
  ];
  for (const [name, method, target] of BLOCKED) {
    it(`${name}: 404 e a Evolution nem é chamada`, async () => {
      const p = await start(okJson);
      const r = await raw(p.port, method, target, { body: method === "POST" ? JSON.stringify({ number: NUMBER, text: "x" }) : undefined });
      expect(r.status).toBe(404);
      expect(p.seen).toHaveLength(0);
    });
  }

  it("métodos não previstos em rotas liberadas: 404", async () => {
    const p = await start(okJson);
    const body = JSON.stringify({ number: NUMBER, text: "x" });
    for (const [method, target] of [["POST", `/instance/connectionState/${INST}`], ["PUT", `/instance/connectionState/${INST}`], ["DELETE", `/instance/connectionState/${INST}`], ["GET", `/message/sendText/${INST}`],
      ["PUT", `/message/sendText/${INST}`], ["PATCH", `/message/sendText/${INST}`], ["DELETE", `/message/sendText/${INST}`], ["GET", `/instance/logout/${INST}`], ["POST", `/instance/logout/${INST}`],
      ["OPTIONS", `/instance/connectionState/${INST}`], ["HEAD", `/instance/connectionState/${INST}`], ["TRACE", `/instance/connectionState/${INST}`]] as const) {
      const r = await raw(p.port, method, target, { body: ["PUT", "PATCH", "POST"].includes(method) ? body : undefined });
      expect(r.status, `${method} ${target}`).toBe(404);
    }
    expect(p.seen).toHaveLength(0);
  });

  it("traversal, codificação, segmentos extras e variações de caminho: 404 e nada chega à Evolution", async () => {
    const p = await start(okJson);
    const targets = [
      `/instance/connectionState/../create`, `/instance/connectionState/${INST}/../../create`, `/instance/connectionState/%2e%2e/create`, `/instance/connectionState/%2E%2E%2Fcreate`,
      `/instance/connectionState/${INST}%2Fextra`, `/instance/connectionState/${INST}%00`, `/instance/connectionState/%49NST`, `/instance%2FconnectionState/${INST}`,
      `//instance/connectionState/${INST}`, `/instance//connectionState/${INST}`, `/instance/connectionState//${INST}`, `/instance/connectionState/${INST}/`, `/instance/connectionState/${INST}/extra`,
      `/instance/connectionState`, `/instance/connectionState/`, `/Instance/connectionState/${INST}`, `/instance/connectionstate/${INST}`, `/instance/connectionState/${INST.toUpperCase()}`,
      `/instance/connectionState/${INST}?x=1`, `/instance/connectionState/${INST}?`, `/instance/connectionState/${INST}#frag`, `/instance/connectionState/${INST};a=b`,
      `/instance/connectionState/${INST}\\..\\create`, `/instance/connectionState/.`, `/instance/connectionState/..`, `/instance/fetchInstances?instanceName=${INST}%26x=1`, `/instance/fetchInstances?instanceName=${INST}?x`,
      `/instance/fetchInstances?instancename=${INST}`, `/instance/fetchInstances/${INST}`, `/${"a".repeat(400)}`,
      `/instance/connectionState/${INST}.json`, `/instance/connectionState/${INST}%20`, `/instance/connectionState/ ${INST}`,
    ];
    for (const t of targets) {
      let status = 0;
      try { status = (await raw(p.port, "GET", t)).status; } catch { status = statusOf(await socketRaw(p.port, `GET ${t} HTTP/1.1`)); }
      expect([404, 400, 0], t).toContain(status); // 400/0 = o próprio Node recusou a linha de pedido
    }
    expect(p.seen).toHaveLength(0);
  });

  it("alvo em forma absoluta, host falso ou destino arbitrário: nada sai do loopback fixo", async () => {
    const internal = await fakeEvolution(okJson); // um "serviço interno" qualquer
    const p = await start(okJson);
    for (const line of [`GET http://127.0.0.1:${internal.port}/instance/connectionState/${INST} HTTP/1.1`, `GET http://evil.example/instance/connectionState/${INST} HTTP/1.1`, `GET //evil.example/instance/connectionState/${INST} HTTP/1.1`,
      `GET @evil.example/instance/connectionState/${INST} HTTP/1.1`, `GET *  HTTP/1.1`, `CONNECT 127.0.0.1:${internal.port} HTTP/1.1`]) {
      const out = await socketRaw(p.port, line);
      expect(statusOf(out), line).not.toBe(200);
    }
    // cabeçalhos que tentam mudar o destino não têm efeito: a Evolution recebe sempre o Host do destino fixo
    const r = await raw(p.port, "GET", `/instance/connectionState/${INST}`, { headers: { host: `127.0.0.1:${internal.port}`, "x-forwarded-host": "evil.example", "x-original-url": "/instance/create", "x-forwarded-for": "6.6.6.6" } });
    expect(r.status).toBe(200);
    expect(internal.seen).toHaveLength(0);
    expect(p.seen[0].headers.host).toBe(`127.0.0.1:${p.up.port}`);
    expect(p.seen[0].url).toBe(`/instance/connectionState/${INST}`);
    expect(Object.keys(p.seen[0].headers).sort()).toEqual(["accept", "apikey", "connection", "host"].sort());
  });

  it("a tabela de rotas liberadas é exatamente esta (qualquer mudança é percebida)", () => {
    expect(ROUTES.map((r: { method: string; path: string; optIn?: string }) => `${r.method} ${r.path}${r.optIn ? " (opt-in)" : ""}`)).toEqual([
      "GET /instance/connectionState", "GET /instance/connect", "DELETE /instance/logout", "GET /instance/fetchInstances", "POST /message/sendText", "POST /message/sendWhatsAppAudio",
      "POST /chat/sendPresence", "POST /chat/fetchProfilePictureUrl", "POST /chat/getBase64FromMediaMessage", "POST /instance/create (opt-in)", "POST /webhook/set (opt-in)",
    ]);
    expect(JSON.stringify(ROUTES.filter((r: { optIn?: string }) => !r.optIn).map((r: { path: string }) => r.path))).not.toMatch(/create|delete|manager|restart|settings|find/);
    expect(JSON.stringify(ROUTES.map((r: { path: string }) => r.path))).not.toMatch(/delete|manager|restart|settings|find/);
    expect((resolveRoute("POST", "/instance/create", { instances: new Set([INST]) }) as { status?: number }).status).toBe(404);
  });
});

describe("proxy do gateway: autenticação e limites de tentativas", () => {
  it("sem chave, chave curta ou com caracteres estranhos: 401 sem chamar a Evolution", async () => {
    const p = await start(okJson);
    const weak: Record<string, string>[] = [{}, { apikey: "curta" }, { apikey: "a".repeat(129) }, { apikey: "a".repeat(30) + " " + "b".repeat(10) }, { apikey: "a".repeat(30) + "$" + "b".repeat(10) }];
    for (const headers of weak) {
      const r = await raw(p.port, "GET", `/instance/connectionState/${INST}`, { auth: false, headers });
      expect(r.status).toBe(401);
    }
    expect(p.seen).toHaveLength(0);
  });

  it("chave que a Evolution recusa (401/403): o código volta e a chave nunca aparece na resposta nem no log", async () => {
    const p = await start((_q, res) => json(res, 401, { message: `chave ${KEY} inválida` }));
    const r = await raw(p.port, "GET", `/instance/connectionState/${INST}`);
    expect(r.status).toBe(401);
    expect(r.body).not.toContain(KEY);
    expect(p.logs.join("\n")).not.toContain(KEY);
  });

  it("tentativas erradas em excesso: 429 para aquela origem (e só para ela); depois da janela volta ao normal", async () => {
    let t = 1_000_000;
    const p = await start((_q, res) => json(res, 401, {}), { failLimit: 3, failWindowMs: 60_000, now: () => t });
    const hit = (ip?: string) => raw(p.port, "GET", `/instance/connectionState/${INST}`, { headers: ip ? { "cf-connecting-ip": ip } : {} });
    for (let i = 0; i < 3; i++) expect((await hit("203.0.113.9")).status).toBe(401);
    expect((await hit("203.0.113.9")).status).toBe(429);
    expect((await hit("198.51.100.7")).status).toBe(401); // outra origem não é atingida
    expect(p.seen).toHaveLength(4); // 3 tentativas + a outra origem; a bloqueada (429) não chegou à Evolution
    t += 61_000;
    expect((await hit("203.0.113.9")).status).toBe(401);
  });

  it("chave com formato inválido também conta como tentativa errada", async () => {
    const p = await start(okJson, { failLimit: 2 });
    for (let i = 0; i < 2; i++) expect((await raw(p.port, "GET", `/instance/connectionState/${INST}`, { auth: false })).status).toBe(401);
    expect((await raw(p.port, "GET", `/instance/connectionState/${INST}`)).status).toBe(429);
  });
});

describe("proxy do gateway: cabeçalhos, segredos e logs", () => {
  it("só a chave é repassada: cookie, authorization e cabeçalhos de proxy ficam para trás; a resposta não traz cookie, servidor nem redirecionamento", async () => {
    const p = await start((_q, res) => json(res, 200, { ok: true }, { "set-cookie": "sessao=1", server: "Evolution", "x-powered-by": "express", location: "http://evil.example", "access-control-allow-origin": "*" }));
    const r = await raw(p.port, "POST", `/message/sendText/${INST}`, { body: JSON.stringify({ number: NUMBER, text: "oi" }), headers: { cookie: "a=b", authorization: "Bearer x", "x-api-key": "outra", "proxy-authorization": "y", "x-forwarded-for": "1.2.3.4", "cf-connecting-ip": "5.6.7.8", "user-agent": "curl" } });
    expect(r.status).toBe(200);
    expect(Object.keys(p.seen[0].headers).sort()).toEqual(["accept", "apikey", "connection", "content-length", "content-type", "host"]);
    for (const h of ["set-cookie", "server", "x-powered-by", "location", "access-control-allow-origin"]) expect(r.headers[h], h).toBeUndefined();
    expect(r.headers["cache-control"]).toBe("no-store");
  });

  it("o log traz só rota, status e tempo: nunca chave, instância, número, texto, endereço do cliente ou corpo", async () => {
    const p = await start((_q, res) => json(res, 200, { texto: "resposta com SEGREDO" }));
    await raw(p.port, "POST", `/message/sendText/${INST}`, { body: JSON.stringify({ number: NUMBER, text: "mensagem privada do cliente" }), headers: { "cf-connecting-ip": "203.0.113.9" } });
    await raw(p.port, "GET", `/instance/connectionState/${OTHER}`);
    await raw(p.port, "GET", `/instance/connectionState/${INST}`, { auth: false });
    const all = p.logs.join("\n");
    expect(p.logs.length).toBe(3);
    for (const bad of [KEY, INST, OTHER, NUMBER, "mensagem privada", "SEGREDO", "203.0.113.9", "apikey"]) expect(all).not.toContain(bad);
    expect(p.logs[0]).toMatch(/^gateway-proxy: rota=sendText status=200 ms=\d+$/);
    expect(p.logs[1]).toMatch(/rota=bloqueada status=404/);
  });
});

describe("proxy do gateway: corpos e formatos de pedido", () => {
  const post = (port: number, target: string, body: unknown, headers: Record<string, string> = {}) => raw(port, "POST", target, { body: typeof body === "string" ? body : JSON.stringify(body), headers });

  it("sendText: campos a mais, texto vazio ou longo, número fora do padrão e JSON inválido são recusados (400) sem chegar à Evolution", async () => {
    const p = await start(okJson);
    const t = `/message/sendText/${INST}`;
    const bad: unknown[] = [
      { number: NUMBER, text: "oi", delay: 1200 }, { number: NUMBER, text: "oi", mentions: ["x"] }, { number: NUMBER, text: "oi", webhookUrl: "http://evil.example" }, { number: NUMBER }, { text: "oi" },
      { number: NUMBER, text: "" }, { number: NUMBER, text: "x".repeat(4097) }, { number: NUMBER, text: 5 }, { number: 5511999990000, text: "oi" }, { number: "../../x", text: "oi" }, { number: "123", text: "oi" },
      { number: `${NUMBER}@g.us`, text: "oi" }, { number: "5511999990000@s.whatsapp.net/../x", text: "oi" }, [], "texto", null, 7, '{"number":"5511999990000","text":"oi","__proto__":{"a":1}}', "não é json", "",
    ];
    for (const b of bad) expect((await post(p.port, t, b)).status, JSON.stringify(b)?.slice(0, 60)).toBe(400);
    expect(p.seen).toHaveLength(0);
  });

  it("sendText aceita o limite exato (4096) e o número no formato @lid / @s.whatsapp.net", async () => {
    const p = await start(okJson);
    for (const number of [NUMBER, `${NUMBER}@s.whatsapp.net`, "123456789012@lid"]) expect((await post(p.port, `/message/sendText/${INST}`, { number, text: "x".repeat(4096) })).status).toBe(200);
    expect(p.seen).toHaveLength(3);
  });

  it("o corpo enviado à Evolution é REFEITO: campos fora da lista nunca passam (ordem e duplicatas do original não importam)", async () => {
    const p = await start(okJson);
    await post(p.port, `/message/sendText/${INST}`, '{"text":"oi","number":"5511999990000"}');
    expect(p.seen[0].body).toBe('{"number":"5511999990000","text":"oi"}');
    await post(p.port, `/chat/getBase64FromMediaMessage/${INST}`, { message: { key: { id: "A1", fromMe: false }, extra: { x: 1 } } });
    expect(p.seen).toHaveLength(1); // 'extra' dentro de message é recusado
  });

  it("sendPresence: só composing/recording/paused e atraso entre 0 e 60 s", async () => {
    const p = await start(okJson);
    const t = `/chat/sendPresence/${INST}`;
    for (const b of [{ number: NUMBER, presence: "available", delay: 1 }, { number: NUMBER, presence: "composing", delay: -1 }, { number: NUMBER, presence: "composing", delay: 60001 }, { number: NUMBER, presence: "composing", delay: 1.5 }, { number: NUMBER, presence: "composing" }, { number: NUMBER, presence: "composing", delay: "10" }]) {
      expect((await post(p.port, t, b)).status).toBe(400);
    }
    for (const b of [{ number: NUMBER, presence: "paused", delay: 0 }, { number: NUMBER, presence: "recording", delay: 60000 }]) expect((await post(p.port, t, b)).status).toBe(200);
  });

  it("áudio: base64 válido passa (até ~10 MB de áudio); base64 inválido e vazio são recusados", async () => {
    const p = await start(okJson);
    const t = `/message/sendWhatsAppAudio/${INST}`;
    const big = Buffer.alloc(3 * 1024 * 1024, 7).toString("base64"); // 3 MB de áudio -> ~4 MB de JSON: dentro do limite
    expect((await post(p.port, t, { number: NUMBER, audio: big })).status).toBe(200);
    expect(p.seen[0].body.length).toBeGreaterThan(4_000_000);
    for (const audio of ["", "curto", "não base64 !!!!!!!!!!!!!!!!!!", "data:audio/ogg;base64,AAAAAAAAAAAAAAAAAAAA", "A".repeat(20) + "="]) {
      if (audio === "A".repeat(20) + "=") continue; // padding válido
      expect((await post(p.port, t, { number: NUMBER, audio })).status, audio.slice(0, 20)).toBe(400);
    }
  });

  it("pedido grande demais: 413 pelo Content-Length e também sem Content-Length (corte durante a leitura); a Evolution não é chamada", async () => {
    const p = await start(okJson);
    const t = `/message/sendText/${INST}`;
    const huge = JSON.stringify({ number: NUMBER, text: "x".repeat(200_000) });
    expect((await post(p.port, t, huge)).status).toBe(413);
    // sem Content-Length (chunked)
    const status = await new Promise<number>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port: p.port, method: "POST", path: t, headers: { apikey: KEY, "content-type": "application/json", "transfer-encoding": "chunked" }, agent: false }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      req.on("error", () => resolve(413)); // o corte pode derrubar a conexão antes da resposta: também é recusa
      for (let i = 0; i < 10; i++) req.write("x".repeat(20_000));
      req.end();
    });
    expect(status).toBe(413);
    // áudio acima do teto (14 MB)
    const tooBig = JSON.stringify({ number: NUMBER, audio: "A".repeat(15 * 1024 * 1024) });
    const r2 = await new Promise<number>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port: p.port, method: "POST", path: `/message/sendWhatsAppAudio/${INST}`, headers: { apikey: KEY, "content-type": "application/json", "content-length": String(Buffer.byteLength(tooBig)) }, agent: false }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      req.on("error", () => resolve(413));
      req.end(tooBig);
    });
    expect(r2).toBe(413);
    expect(p.seen).toHaveLength(0);
  });

  it("Content-Type diferente de JSON: 415; GET/DELETE com corpo: 400", async () => {
    const p = await start(okJson);
    expect((await raw(p.port, "POST", `/message/sendText/${INST}`, { body: "number=1&text=2", headers: { "content-type": "application/x-www-form-urlencoded" } })).status).toBe(415);
    expect((await raw(p.port, "POST", `/message/sendText/${INST}`, { body: JSON.stringify({ number: NUMBER, text: "oi" }), headers: { "content-type": "text/plain" } })).status).toBe(415);
    expect((await raw(p.port, "GET", `/instance/connectionState/${INST}`, { body: "{}" })).status).toBe(400);
    expect((await raw(p.port, "DELETE", `/instance/logout/${INST}`, { body: "{}" })).status).toBe(400);
    expect(p.seen).toHaveLength(0);
  });

  it("getBase64FromMediaMessage: exige o id da mensagem; recusa objetos aninhados, nomes perigosos e valores enormes", async () => {
    const p = await start(okJson);
    const t = `/chat/getBase64FromMediaMessage/${INST}`;
    const bad = [
      { message: {} }, { message: { key: {} } }, { message: { key: { id: "../x" } } }, { message: { key: { id: "A1", nested: { a: 1 } } } }, { message: { key: { id: "A1", ["__proto__"]: 1 } } },
      { message: { key: { id: "A1", big: "x".repeat(5000) } } }, { message: { key: { id: "A1" }, message: { imageMessage: { a: 1 } } } },
      { message: { key: { id: "A1" } }, other: 1 }, { key: { id: "A1" } },
    ];
    for (const b of bad) expect((await post(p.port, t, typeof b === "string" ? b : JSON.stringify(b))).status, JSON.stringify(b).slice(0, 50)).toBe(400);
    expect((await post(p.port, t, { message: { key: { id: "A1" } } })).status).toBe(200); // sem referência: a Naya manda só o id
  });
});

describe("proxy do gateway: áudio recebido no formato REAL do webhook (mediaKey como buffer serializado)", () => {
  const bytes = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i), (i * 7) % 256]));
  const real = (over: Record<string, unknown> = {}) => ({ message: { key: { id: "3EB0ABC", remoteJid: `${NUMBER}@s.whatsapp.net`, fromMe: false }, message: { audioMessage: { url: "https://mmg.whatsapp.net/v/t62.7117-24/abc.enc?ccb=11-4", mimetype: "audio/ogg; codecs=opus", mediaKey: bytes(32), fileSha256: bytes(32), fileEncSha256: bytes(32), directPath: "/v/t62.7117-24/abc.enc?ccb=11-4&oh=01", waveform: bytes(64), seconds: 4, ptt: true, contextInfo: { stanzaId: "X1", ephemeralSettingTimestamp: 0 }, ...over } } } });
  const t = `/chat/getBase64FromMediaMessage/${INST}`;
  const post = (port: number, body: unknown) => raw(port, "POST", t, { body: JSON.stringify(body) });

  it("o ref que o parser da Naya guarda (amostra real do repositório) passa pelo proxy e chega igual à Evolution", async () => {
    const fixture = JSON.parse(fs.readFileSync(path.join(process.cwd(), "tests/unit/fixtures/evolution/audio.json"), "utf8"));
    const msg = (fixture.data ?? fixture).message.audioMessage;
    expect(msg.url).toBe("[removido]"); // a amostra do repositório tem o endereço censurado; num webhook real é do WhatsApp
    msg.url = "https://mmg.whatsapp.net/v/t62.7117-24/fixture.enc?ccb=11-4";
    const parsed = evolutionDriver.parseWebhook(fixture);
    const media = parsed.message?.msg.media;
    expect(media?.ref).toBeTruthy();
    const p = await start((_q, res) => json(res, 200, { base64: Buffer.from("audio").toString("base64"), mimetype: "audio/ogg; codecs=opus" }));
    const got = await evolutionDriver.downloadMedia({ baseUrl: `http://127.0.0.1:${p.port}`, instance: INST, token: KEY }, media!.fileId, media);
    expect(got?.mime).toBe("audio/ogg");
    expect(JSON.parse(p.seen[0].body)).toEqual({ message: media!.ref });
  });

  it("áudio com mediaKey/fileSha256/waveform como objetos, contextInfo e lista passa; o corpo enviado é a cópia refeita", async () => {
    const p = await start(okJson);
    const body = real({ lista: [1, 2, 3] });
    expect((await post(p.port, body)).status).toBe(200);
    expect(JSON.parse(p.seen[0].body)).toEqual(body);
  });

  it("endereço de download fora do WhatsApp/Meta, http, com usuário/porta, ou directPath estranho: 400 (a Evolution não busca URL de terceiros)", async () => {
    const p = await start(okJson);
    for (const over of [
      { url: "https://evil.example/a.enc" }, { url: "http://mmg.whatsapp.net/a.enc" }, { url: "https://mmg.whatsapp.net.evil.example/a.enc" }, { url: "https://user:pw@mmg.whatsapp.net/a" }, { url: "https://mmg.whatsapp.net:8443/a" },
      { url: "https://127.0.0.1/a" }, { url: "https://169.254.169.254/latest" }, { url: 5 }, { url: "não é url" }, { directPath: "http://evil.example/x" }, { directPath: "/v/../../etc" }, { directPath: "v/sem-barra" }, { directPath: 7 },
    ]) expect((await post(p.port, real(over))).status, JSON.stringify(over)).toBe(400);
    expect(p.seen).toHaveLength(0);
  });

  it("árvore grande demais, funda demais ou com nomes perigosos: 400", async () => {
    const p = await start(okJson);
    const deep = { a: { b: { c: { d: 1 } } } };
    const many = Object.fromEntries(Array.from({ length: 1100 }, (_, i) => [`k${i}`, 1]));
    for (const over of [{ deep }, { many }, { lista: Array.from({ length: 1100 }, () => 1) }, { grande: "x".repeat(5000) }, { "nome ruim": 1 }]) {
      const r = await post(p.port, real(over as Record<string, unknown>));
      expect(r.status, Object.keys(over)[0]).toBe(400);
    }
    const proto = '{"message":{"key":{"id":"A1"},"message":{"audioMessage":{"seconds":1,"x":{"__proto__":{"a":1}}}}}}';
    expect((await raw(p.port, "POST", t, { body: proto })).status).toBe(400);
    expect((await raw(p.port, "POST", t, { body: proto.replace("__proto__", "constructor") })).status).toBe(400);
    expect(p.seen).toHaveLength(0);
  });
});

describe("proxy do gateway: falhas e tempo", () => {
  it("a Evolution não responde dentro do prazo: 504, e o envio NÃO é repetido (uma única chamada)", async () => {
    const p = await start(() => undefined /* nunca responde */, { timeoutCapMs: 200 });
    const r = await raw(p.port, "POST", `/message/sendText/${INST}`, { body: JSON.stringify({ number: NUMBER, text: "oi" }) });
    expect(r.status).toBe(504);
    await new Promise((x) => setTimeout(x, 300));
    expect(p.seen).toHaveLength(1);
  });

  it("resposta que pinga um byte por vez também estoura o prazo TOTAL, sem prender a vaga", async () => {
    const p = await start((_q, res) => { res.writeHead(200, { "content-type": "application/json" }); res.write("{"); const t = setInterval(() => res.write(" "), 40); res.on("close", () => clearInterval(t)); }, { timeoutCapMs: 300, maxConcurrent: 1 });
    const t0 = Date.now();
    const r = await raw(p.port, "GET", `/instance/connectionState/${INST}`);
    expect([502, 504]).toContain(r.status);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect((await raw(p.port, "GET", `/instance/connectionState/${INST}`)).status).not.toBe(503); // a vaga voltou
  });

  it("a Evolution derruba a conexão: 502 sem repetir; a Evolution desligada: 502", async () => {
    const p = await start((req) => req.socket.destroy());
    expect((await raw(p.port, "POST", `/message/sendText/${INST}`, { body: JSON.stringify({ number: NUMBER, text: "oi" }) })).status).toBe(502);
    expect(p.seen).toHaveLength(1);
    const dead = await fakeEvolution(okJson);
    const port = dead.port;
    await new Promise<void>((r) => dead.server.close(() => r()));
    const proxy = createGatewayProxy({ upstream: { host: "127.0.0.1", port }, instances: [INST], log: () => undefined });
    const pp = await listen(proxy);
    const r = await raw(pp, "GET", `/instance/connectionState/${INST}`);
    expect(r.status).toBe(502);
    expect(JSON.parse(r.body)).toEqual({ error: "gateway_indisponivel" });
  });

  it("resposta com redirecionamento, que não é JSON ou grande demais: 502 (nada disso é repassado)", async () => {
    let mode = "redirect";
    const p = await start((_q, res) => {
      if (mode === "redirect") { res.writeHead(302, { location: "http://evil.example/" }); res.end("x"); }
      else if (mode === "html") { res.writeHead(200, { "content-type": "text/html" }); res.end("<html>admin</html>"); }
      else if (mode === "huge") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ x: "y".repeat(200_000) })); } // logout: limite 64 KB
      else { res.writeHead(200, { "content-type": "application/json" }); res.write("{\"x\":\""); const t = setInterval(() => res.write("y".repeat(20_000)), 5); res.on("close", () => clearInterval(t)); } // sem Content-Length
    });
    for (const m of ["redirect", "html", "huge", "stream"]) {
      mode = m;
      const r = await raw(p.port, "DELETE", `/instance/logout/${INST}`);
      expect(r.status, m).toBe(502);
      expect(r.body).not.toMatch(/admin|evil|yyyy/);
      expect(r.headers.location).toBeUndefined();
    }
  });

  it("resposta de mídia (base64 grande) passa até o limite da rota de mídia, e a de QR até 1 MB", async () => {
    const p = await start((req, res) => json(res, 200, req.url?.includes("getBase64") ? { base64: "A".repeat(6 * 1024 * 1024), mimetype: "audio/ogg" } : { base64: "B".repeat(200_000) }));
    const m = await raw(p.port, "POST", `/chat/getBase64FromMediaMessage/${INST}`, { body: JSON.stringify({ message: { key: { id: "A1" } } }) });
    expect(m.status).toBe(200);
    expect(JSON.parse(m.body).base64.length).toBe(6 * 1024 * 1024);
    expect((await raw(p.port, "GET", `/instance/connect/${INST}`)).status).toBe(200);
  });

  it("limite de pedidos simultâneos: o excedente recebe 503, e a vaga volta quando o pedido termina", async () => {
    const releases: (() => void)[] = [];
    const p = await start((_q, res) => { releases.push(() => json(res, 200, { ok: true })); }, { maxConcurrent: 2, timeoutCapMs: 5000 });
    const a = raw(p.port, "GET", `/instance/connectionState/${INST}`);
    const b = raw(p.port, "GET", `/instance/connectionState/${INST}`);
    await new Promise((x) => setTimeout(x, 100));
    expect((await raw(p.port, "GET", `/instance/connectionState/${INST}`)).status).toBe(503);
    releases.forEach((r) => r());
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(200);
    const c = raw(p.port, "GET", `/instance/connectionState/${INST}`);
    await new Promise((x) => setTimeout(x, 100));
    releases.at(-1)?.();
    expect((await c).status).toBe(200);
  });

  it("quem chamou desistiu: a conexão com a Evolution é fechada, a vaga é liberada e nada é reenviado", async () => {
    let upstreamClosed = false;
    const p = await start((req) => { req.on("close", () => { upstreamClosed = true; }); }, { maxConcurrent: 1, timeoutCapMs: 5000 });
    await new Promise<void>((resolve) => {
      const req = http.request({ host: "127.0.0.1", port: p.port, method: "GET", path: `/instance/connectionState/${INST}`, headers: { apikey: KEY }, agent: false }, () => undefined);
      req.on("error", () => undefined);
      req.end();
      setTimeout(() => { req.destroy(); resolve(); }, 150);
    });
    await new Promise((x) => setTimeout(x, 200));
    expect(upstreamClosed).toBe(true);
    expect(p.seen).toHaveLength(1);
    expect(p.logs.filter((l) => /rota=connectionState status=499 ms=\d+$/.test(l))).toHaveLength(1);
    const ok = await start(okJson, { maxConcurrent: 1 });
    expect((await raw(ok.port, "GET", `/instance/connectionState/${INST}`)).status).toBe(200);
  });
});

describe("proxy do gateway: código de pareamento (connect com número)", () => {
  it("connect aceita só ?number= com 10 a 15 dígitos e repassa igual; qualquer outro parâmetro é 404", async () => {
    const p = await start(okJson);
    expect((await raw(p.port, "GET", `/instance/connect/${INST}?number=5561999990000`)).status).toBe(200);
    expect(p.seen[0].url).toBe(`/instance/connect/${INST}?number=5561999990000`);
    for (const t of [`/instance/connect/${INST}?number=123`, `/instance/connect/${INST}?number=5561999990000&x=1`, `/instance/connect/${INST}?numero=5561999990000`,
      `/instance/connect/${INST}?number=+5561999990000`, `/instance/connect/${INST}?number=5561999990000?x`, `/instance/connectionState/${INST}?number=5561999990000`, `/instance/connect/outra?number=5561999990000`]) {
      expect((await raw(p.port, "GET", t)).status).toBe(404);
    }
    expect(p.seen).toHaveLength(1);
  });
});

describe("proxy do gateway: criar instância (só se for ligado de propósito)", () => {
  const TOKEN = "a".repeat(48);
  const body = (over: Record<string, unknown> = {}) => ({ instanceName: INST, token: TOKEN, qrcode: false, integration: "WHATSAPP-BAILEYS", ...over });

  it("desligado por padrão: 404 sem chamar a Evolution", async () => {
    const p = await start(okJson);
    expect((await raw(p.port, "POST", "/instance/create", { body: JSON.stringify(body()) })).status).toBe(404);
    expect(p.seen).toHaveLength(0);
  });

  it("ligado: só a instância liberada, no formato exato da Naya; o resto é recusado", async () => {
    const p = await start(okJson, { allowCreate: true });
    expect((await raw(p.port, "POST", "/instance/create", { body: JSON.stringify(body()) })).status).toBe(200);
    expect(p.seen[0].url).toBe("/instance/create");
    expect(JSON.parse(p.seen[0].body)).toEqual(body());
    for (const b of [body({ instanceName: "outra-instancia" }), body({ token: "curto" }), body({ token: "A".repeat(48) }), body({ qrcode: true }), body({ integration: "EVOLUTION" }),
      body({ webhook: { url: "https://evil.example" } }), body({ number: "5561999999999" })]) {
      expect((await raw(p.port, "POST", "/instance/create", { body: JSON.stringify(b) })).status).toBe(400);
    }
    for (const t of [`/instance/create/${INST}`, "/instance/create?x=1", "/instance/create/"]) expect((await raw(p.port, "POST", t, { body: JSON.stringify(body()) })).status).toBe(404);
    expect((await raw(p.port, "GET", "/instance/create")).status).toBe(404);
    expect(p.seen).toHaveLength(1);
  });
});

describe("proxy do gateway: webhook (só se for ligado de propósito)", () => {
  const hook = (over: Record<string, unknown> = {}, hdr: Record<string, unknown> = {}) => ({ webhook: { enabled: true, url: `${WEBHOOK_ORIGIN}/api/webhooks/gateway`, headers: { "x-naya-gateway-secret": SECRET_VALUE, ...hdr }, byEvents: false, base64: false, events: ["MESSAGES_UPSERT", "CONNECTION_UPDATE"], ...over } });

  it("ligado: só o destino da Naya, com o cabeçalho do segredo e os dois eventos; o resto é recusado", async () => {
    const p = await start(okJson, { allowWebhookSet: true, webhookOrigin: WEBHOOK_ORIGIN });
    const t = `/webhook/set/${INST}`;
    expect((await raw(p.port, "POST", t, { body: JSON.stringify(hook()) })).status).toBe(200);
    expect(JSON.parse(p.seen[0].body)).toEqual(hook());
    for (const b of [hook({ url: "https://evil.example/api/webhooks/gateway" }), hook({ url: `${WEBHOOK_ORIGIN}/outro/caminho` }), hook({ url: `${WEBHOOK_ORIGIN}/api/webhooks/gateway?x=1` }), hook({ url: "http://app.naya.test/api/webhooks/gateway" }),
      hook({ enabled: false }), hook({ byEvents: true }), hook({ base64: true }), hook({ events: ["SEND_MESSAGE"] }), hook({ events: [] }), hook({}, { "x-outro": "1" }), hook({ extra: 1 }), hook({}, { "x-naya-gateway-secret": "curto" })]) {
      expect((await raw(p.port, "POST", t, { body: JSON.stringify(b) })).status).toBe(400);
    }
    expect(p.seen).toHaveLength(1);
  });

  it("ligar exige o endereço https da Naya; desligado por padrão", () => {
    const base = { upstream: { host: "127.0.0.1", port: 9 }, instances: [INST] };
    expect(() => createGatewayProxy({ ...base, allowWebhookSet: true })).toThrow();
    expect(() => createGatewayProxy({ ...base, allowWebhookSet: true, webhookOrigin: "http://app.naya.test" })).toThrow();
    expect(() => createGatewayProxy({ ...base, allowWebhookSet: true, webhookOrigin: "https://app.naya.test/caminho" })).toThrow();
    expect(() => createGatewayProxy({ ...base, allowWebhookSet: true, webhookOrigin: WEBHOOK_ORIGIN })).not.toThrow();
  });
});

describe("proxy do gateway: configuração segura", () => {
  it("o destino só pode ser loopback http, sem caminho, usuário nem parâmetros", () => {
    expect(parseUpstream("http://127.0.0.1:8080")).toEqual({ host: "127.0.0.1", port: 8080 });
    expect(parseUpstream("http://localhost:8080/")).toEqual({ host: "127.0.0.1", port: 8080 });
    for (const bad of ["http://10.0.0.5:8080", "http://192.168.0.2:8080", "http://evil.example:8080", "https://127.0.0.1:8080", "http://0.0.0.0:8080", "http://127.0.0.1:8080/x", "http://user:pw@127.0.0.1:8080", "http://127.0.0.1:8080?x=1", "http://127.0.0.1:99999", "ftp://127.0.0.1", "não é url"]) {
      expect(() => parseUpstream(bad), bad).toThrow();
    }
  });
  it("sem instância liberada ou com destino fora do loopback, o proxy nem é criado", () => {
    expect(() => createGatewayProxy({ upstream: { host: "127.0.0.1", port: 8080 }, instances: [] })).toThrow();
    expect(() => createGatewayProxy({ upstream: { host: "10.0.0.5", port: 8080 }, instances: [INST] })).toThrow();
    expect(() => createGatewayProxy({ upstream: { host: "evil.example", port: 8080 }, instances: [INST] })).toThrow();
  });
  it("o código do proxy: não abre túnel nem processo, não escuta fora do loopback, não lê o ambiente além do inicializador e não é importado pelo app", () => {
    const dir = path.join(process.cwd(), "scripts", "gateway-proxy");
    const read = (f: string) => fs.readFileSync(path.join(dir, f), "utf8");
    for (const f of ["rules.mjs", "proxy.mjs", "serve.mjs"]) {
      const code = read(f).split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
      expect(code, f).not.toMatch(/cloudflared|child_process|\bspawn\(|execSync|execFile|\bfork\(|trycloudflare|writeFile|appendFile|createWriteStream/);
      expect(code, f).not.toMatch(/0\.0\.0\.0|"::"/);
    }
    expect(read("proxy.mjs")).not.toMatch(/process\.env/);
    expect(read("rules.mjs")).not.toMatch(/process\.env|node:http|node:net/);
    expect(read("serve.mjs")).toMatch(/server\.listen\(port, "127\.0\.0\.1"/);
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const f of walk(path.join(process.cwd(), "src"))) expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/gateway-proxy/);
  });
});

describe("proxy do gateway: compatível com o driver REAL da Naya (o que o driver envia passa)", () => {
  it("connectionState, connectionInfo, connect (QR), logout, sendText, sendVoice, sendPresence, profilePicture, downloadMedia e createInstance (reaproveita) funcionam pelo proxy", async () => {
    const p = await start((req, res, seen) => {
      if (seen.url.startsWith("/instance/connectionState/")) return json(res, 200, { instance: { instanceName: INST, state: "open" } });
      if (seen.url.startsWith("/instance/fetchInstances")) return json(res, 200, [{ name: INST, ownerJid: `${NUMBER}@s.whatsapp.net` }]);
      if (seen.url.startsWith("/instance/connect/")) return json(res, 200, { base64: "data:image/png;base64," + "QUJD".repeat(20), count: 1 });
      if (seen.url.startsWith("/instance/logout/")) return json(res, 200, { status: "SUCCESS" });
      if (seen.url.startsWith("/message/")) return json(res, 201, { key: { id: "WAID1" } });
      if (seen.url.startsWith("/chat/fetchProfilePictureUrl/")) return json(res, 200, { profilePictureUrl: null });
      if (seen.url.startsWith("/chat/getBase64FromMediaMessage/")) return json(res, 200, { base64: Buffer.from("audio").toString("base64"), mimetype: "audio/ogg; codecs=opus" });
      return json(res, 200, {});
    }, { timeoutCapMs: 3000 });
    const a = { baseUrl: `http://127.0.0.1:${p.port}`, instance: INST, token: KEY };
    expect(await evolutionDriver.connectionState(a)).toEqual({ ok: true, data: { state: "conectado" } });
    expect(await evolutionDriver.connectionInfo(a)).toEqual({ ok: true, data: { phone: NUMBER } });
    const qr = await evolutionDriver.connect(a);
    expect(qr.ok && qr.data.status).toBe("waiting_qr");
    expect(await evolutionDriver.logout(a)).toEqual({ ok: true, data: { alreadyDisconnected: false } });
    expect(await evolutionDriver.sendText(a, NUMBER, "olá 💜")).toEqual({ ok: true, data: { externalId: "evolution:WAID1" } });
    expect(await evolutionDriver.sendText(a, "123456789012@lid", "olá")).toMatchObject({ ok: true });
    expect(await evolutionDriver.sendVoice(a, NUMBER, { data: new Uint8Array(2000).fill(3), mime: "audio/ogg" })).toMatchObject({ ok: true });
    expect(await evolutionDriver.sendPresence(a, NUMBER, "composing", 1500)).toEqual({ ok: true, data: {} });
    expect(await evolutionDriver.sendPresence(a, NUMBER, "paused", 0)).toEqual({ ok: true, data: {} });
    expect(await evolutionDriver.profilePicture(a, NUMBER)).toBeNull();
    const media = await evolutionDriver.downloadMedia(a, "3EB0ABC", { ref: { key: { id: "3EB0ABC", remoteJid: `${NUMBER}@s.whatsapp.net`, fromMe: false }, message: { audioMessage: { url: "https://mmg.whatsapp.net/x", mediaKey: "k", seconds: 3, ptt: true } } } } as never);
    expect(media?.mime).toBe("audio/ogg");
    expect(await evolutionDriver.downloadMedia(a, "3EB0ABC")).not.toBeNull(); // sem referência: só o id
    expect(await evolutionDriver.createInstance({ ...a, adminKey: "chave-global-de-teste-0000000001" })).toEqual({ ok: true, data: { instance: INST, created: false } });
    expect(p.seen.every((s) => s.headers.apikey === KEY)).toBe(true);
    expect(p.seen.some((s) => s.url.includes("/instance/create"))).toBe(false);
  });

  it("o driver pedindo /instance/create pelo proxy (instância sumiu): bloqueado, a Evolution não recebe a criação", async () => {
    const p = await start((_q, res, seen) => json(res, seen.url.startsWith("/instance/connectionState/") ? 404 : 201, {}));
    const r = await evolutionDriver.createInstance({ baseUrl: `http://127.0.0.1:${p.port}`, instance: INST, token: KEY, adminKey: "chave-global-de-teste-0000000001" });
    expect(r.ok).toBe(false);
    expect(p.seen.some((s) => s.url.includes("/instance/create"))).toBe(false);
  });

  it("o driver com webhook/set pelo proxy: bloqueado por padrão", async () => {
    const p = await start(okJson);
    const r = await evolutionDriver.setWebhook({ baseUrl: `http://127.0.0.1:${p.port}`, instance: INST, token: KEY }, { url: `${WEBHOOK_ORIGIN}/api/webhooks/gateway`, secret: SECRET_VALUE, events: ["message", "connection"] });
    expect(r.ok).toBe(false);
    expect(p.seen).toHaveLength(0);
  });

  it("o driver com webhook/set pelo proxy ligado: o corpo do driver passa", async () => {
    const p = await start(okJson, { allowWebhookSet: true, webhookOrigin: WEBHOOK_ORIGIN });
    const r = await evolutionDriver.setWebhook({ baseUrl: `http://127.0.0.1:${p.port}`, instance: INST, token: KEY }, { url: `${WEBHOOK_ORIGIN}/api/webhooks/gateway`, secret: SECRET_VALUE, events: ["message", "connection"] });
    expect(r.ok).toBe(true);
    expect(p.seen).toHaveLength(1);
  });
});
