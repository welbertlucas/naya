// Proxy do gateway (F47): servidor HTTP com lista de permissões na frente da Evolution. NÃO é um proxy genérico.
// - Só encaminha as rotas de rules.mjs, para as instâncias liberadas, com o corpo REFEITO a partir dos campos validados.
// - O destino é fixo (loopback, definido na partida). Nada do cliente escolhe host, porta nem caminho.
// - A autenticação continua sendo a da Evolution: o proxy só exige que o cabeçalho apikey exista e tenha formato plausível, e repassa SÓ ele.
// - Sem tentativas automáticas (um envio nunca é repetido), sem arquivo de log, sem guardar chave nem corpo. Não abre túnel nem escuta fora do loopback.
import http from "node:http";
import { APIKEY, LIMITS, rebuildBody, resolveRoute } from "./rules.mjs";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" };

export function parseUpstream(value) {
  const u = new URL(value);
  if (u.protocol !== "http:" || !LOOPBACK.has(u.hostname) || u.username || u.password || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) throw new Error("O destino da Evolution precisa ser http://127.0.0.1:<porta> (só loopback)");
  const port = Number(u.port || 80);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Porta do destino inválida");
  return { host: u.hostname === "localhost" ? "127.0.0.1" : u.hostname.replace(/^\[|\]$/g, ""), port };
}

// options: { upstream:{host,port}, instances:string[], allowCreate?, allowWebhookSet?, webhookOrigin?, maxConcurrent?, timeoutCapMs?, failLimit?, failWindowMs?, log?:(line)=>void, now?:()=>number }
export function createGatewayProxy(options) {
  const upstream = options.upstream;
  if (!upstream || !LOOPBACK.has(upstream.host.replace(/^\[|\]$/g, ""))) throw new Error("Destino fora do loopback");
  const instances = new Set(options.instances ?? []);
  if (instances.size === 0) throw new Error("Informe ao menos uma instância liberada");
  const cfg = { instances, allowCreate: !!options.allowCreate, allowWebhookSet: !!options.allowWebhookSet, webhookOrigin: options.allowWebhookSet ? options.webhookOrigin : undefined };
  if (cfg.allowWebhookSet && !/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(cfg.webhookOrigin ?? "")) throw new Error("Liberar o webhook exige o endereço https da Naya (origem)");
  const maxConcurrent = options.maxConcurrent ?? 16;
  const failLimit = options.failLimit ?? 10, failWindowMs = options.failWindowMs ?? 60_000;
  const log = options.log ?? (() => undefined);
  const now = options.now ?? Date.now;
  const fails = new Map(); // origem (cabeçalho do Cloudflare, ou "local") -> { count, since }
  let inFlight = 0;

  const send = (res, status, body = "") => {
    if (res.destroyed) return;
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(status, { ...JSON_HEADERS, "content-length": Buffer.byteLength(body) });
    res.end(body);
  };
  const origin = (req) => { const v = req.headers["cf-connecting-ip"]; return typeof v === "string" && v.length <= 64 ? v : "local"; };
  const blocked = (who) => { const f = fails.get(who); return !!f && now() - f.since < failWindowMs && f.count >= failLimit; };
  const noteFail = (who) => {
    const f = fails.get(who);
    if (!f || now() - f.since >= failWindowMs) {
      if (fails.size >= 1000) fails.delete(fails.keys().next().value);
      fails.set(who, { count: 1, since: now() });
    } else f.count++;
  };

  // Lê o corpo até o limite e PARA ao passar dele.
  const readBody = (req, max) => new Promise((resolve) => {
    if (Number(req.headers["content-length"] ?? 0) > max) return resolve(null);
    const chunks = []; let size = 0, over = false;
    req.on("data", (c) => { if (over) return; size += c.length; if (size > max) { over = true; chunks.length = 0; resolve(null); } else chunks.push(c); });
    req.on("end", () => { if (!over) resolve(Buffer.concat(chunks).toString("utf8")); });
    req.on("error", () => resolve(null));
  });

  const server = http.createServer(async (req, res) => {
    const started = now();
    let label = "bloqueada";
    const done = (status) => log(`gateway-proxy: rota=${label} status=${status} ms=${now() - started}`); // sem caminho, instância, origem nem chave
    const reply = (status, body) => { send(res, status, body); done(status); };
    try {
      const hit = resolveRoute(req.method ?? "", req.url ?? "", cfg);
      if (!hit.route) return reply(404);
      label = hit.route.name;
      const who = origin(req);
      if (blocked(who)) return reply(429, JSON.stringify({ error: "muitas_tentativas" }));
      const key = req.headers.apikey;
      if (typeof key !== "string" || !APIKEY.test(key)) { noteFail(who); return reply(401); }
      if (inFlight >= maxConcurrent) return reply(503, JSON.stringify({ error: "ocupado" }));

      let payload = null, timeoutMs = hit.route.timeoutMs;
      if (hit.route.method === "POST") {
        if (!/^application\/json(\s*;|$)/i.test(String(req.headers["content-type"] ?? ""))) return reply(415);
        const raw = await readBody(req, hit.route.maxBody);
        if (raw === null) return reply(413);
        const rebuilt = rebuildBody(hit.route, raw, cfg);
        if (!rebuilt) return reply(400, JSON.stringify({ error: "pedido_invalido" }));
        payload = rebuilt.text;
        if (typeof timeoutMs === "function") timeoutMs = timeoutMs(rebuilt.clean);
      } else if (Number(req.headers["content-length"] ?? 0) > 0 || req.headers["transfer-encoding"]) return reply(400);

      timeoutMs = Math.min(timeoutMs, options.timeoutCapMs ?? Infinity); // o teto só existe para os testes
      inFlight++;
      let counted = true, deadline;
      const release = () => { if (counted) { counted = false; inFlight--; clearTimeout(deadline); } };
      const headers = { apikey: key, accept: "application/json", ...(payload !== null ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}) };
      const up = http.request({ host: upstream.host, port: upstream.port, method: hit.route.method, path: hit.upstreamPath, headers, agent: false }, (ures) => {
        const status = ures.statusCode ?? 502;
        const finish = (code, body) => { release(); if (code === 401 || code === 403) noteFail(who); reply(code, body); };
        const type = String(ures.headers["content-type"] ?? "");
        // 3xx não é repassado (o Location poderia apontar para fora). Erro da Evolution: só o código, nunca o corpo dela.
        if (status < 200 || status >= 300) { ures.resume(); ures.on("end", () => finish(status >= 300 && status < 400 ? 502 : status, JSON.stringify({ error: `gateway_http_${status}` }))); return; }
        if (!/^application\/json/i.test(type) || Number(ures.headers["content-length"] ?? 0) > hit.route.maxResponse) { ures.destroy(); finish(502, JSON.stringify({ error: "resposta_invalida" })); return; }
        const chunks = []; let size = 0, over = false;
        ures.on("data", (c) => { if (over) return; size += c.length; if (size > hit.route.maxResponse) { over = true; ures.destroy(); finish(502, JSON.stringify({ error: "resposta_grande_demais" })); } else chunks.push(c); });
        ures.on("end", () => { if (!over) { release(); const body = Buffer.concat(chunks); res.writeHead(status, { ...JSON_HEADERS, "content-length": body.length }); res.end(body); done(status); } });
        ures.on("error", () => { if (!over) finish(502, JSON.stringify({ error: "gateway_indisponivel" })); });
      });
      // Prazo TOTAL (não de inatividade): uma resposta que pinga um byte por vez também é cortada e libera a vaga.
      deadline = setTimeout(() => up.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })), timeoutMs);
      up.on("error", (e) => { release(); if (!res.writableEnded) reply(e.code === "ETIMEDOUT" ? 504 : 502, JSON.stringify({ error: e.code === "ETIMEDOUT" ? "gateway_demorou" : "gateway_indisponivel" })); });
      res.on("close", () => { if (!res.writableEnded) { up.destroy(); done(499); } release(); }); // 499: quem chamou desistiu (aparece no log, sem dados) // quem chamou desistiu: libera a vaga (sem repetir nada)
      up.end(payload ?? undefined);
    } catch {
      if (!res.writableEnded) reply(500, JSON.stringify({ error: "erro_interno" }));
    }
  });
  server.requestTimeout = 60_000;
  server.headersTimeout = 15_000;
  server.maxHeadersCount = 40;
  server.maxRequestsPerSocket = 100;
  return server;
}

export { LIMITS };
