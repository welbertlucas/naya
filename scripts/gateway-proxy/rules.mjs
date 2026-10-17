// Proxy do gateway (F47): REGRAS PURAS. Só decide se uma requisição pode passar e como ela é refeita; não abre rede nem lê ambiente.
// A lista abaixo é a das rotas da Evolution que a Naya realmente chama (src/lib/gateway/evolution.ts). Tudo que não está aqui é bloqueado.
// O destino NUNCA vem do cliente: o caminho enviado à Evolution é montado a partir desta tabela e do nome da instância já validado (nunca do texto recebido).

export const NAME = /^[A-Za-z0-9_-]{1,64}$/;
export const APIKEY = /^[A-Za-z0-9_-]{16,128}$/;
const CHAT = /^(\d{5,20}|[A-Za-z0-9._-]{1,40}@(lid|s\.whatsapp\.net))$/;
const MB = 1024 * 1024;

export const LIMITS = {
  small: 64 * 1024, // corpo de pedido comum
  audio: 14 * MB + 64 * 1024, // 10 MB de áudio em base64 (um terço maior) + JSON em volta
  textMax: 4096, // maxText do canal (whatsapp-gateway.ts)
  presenceMaxMs: 60_000,
  jsonResponse: MB,
  mediaResponse: 14 * MB + 64 * 1024,
};

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const exactKeys = (o, keys) => isObj(o) && Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
const onlyKeys = (o, allowed) => isObj(o) && Object.keys(o).every((k) => allowed.includes(k));

// Objeto "plano" vindo do webhook (chave da mensagem, dados do áudio): só valores simples, nomes seguros, tamanho curto.
function flat(o, maxKeys = 40) {
  if (!isObj(o)) return null;
  const out = {};
  const keys = Object.keys(o);
  if (keys.length > maxKeys) return null;
  for (const k of keys) {
    const v = o[k];
    if (!/^[A-Za-z0-9_]{1,40}$/.test(k) || k === "__proto__") return null;
    if (typeof v === "string") { if (v.length > 4096) return null; }
    else if (!(typeof v === "number" && Number.isFinite(v)) && typeof v !== "boolean" && v !== null) return null;
    out[k] = v;
  }
  return out;
}

const bodies = {
  sendText(b) {
    if (!exactKeys(b, ["number", "text"]) || typeof b.number !== "string" || !CHAT.test(b.number)) return null;
    if (typeof b.text !== "string" || b.text.length < 1 || b.text.length > LIMITS.textMax) return null;
    return { number: b.number, text: b.text };
  },
  sendAudio(b) {
    if (!exactKeys(b, ["number", "audio"]) || typeof b.number !== "string" || !CHAT.test(b.number)) return null;
    if (typeof b.audio !== "string" || b.audio.length < 16 || b.audio.length > LIMITS.audio || !/^[A-Za-z0-9+/]+={0,2}$/.test(b.audio)) return null;
    return { number: b.number, audio: b.audio };
  },
  presence(b) {
    if (!exactKeys(b, ["number", "presence", "delay"]) || typeof b.number !== "string" || !CHAT.test(b.number)) return null;
    if (!["composing", "recording", "paused"].includes(b.presence)) return null;
    if (!Number.isInteger(b.delay) || b.delay < 0 || b.delay > LIMITS.presenceMaxMs) return null;
    return { number: b.number, presence: b.presence, delay: b.delay };
  },
  profile(b) {
    if (!exactKeys(b, ["number"]) || typeof b.number !== "string" || !CHAT.test(b.number)) return null;
    return { number: b.number };
  },
  media(b) {
    if (!exactKeys(b, ["message"]) || !onlyKeys(b.message, ["key", "message"]) || !isObj(b.message.key)) return null;
    const key = flat(b.message.key);
    if (!key || typeof key.id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(key.id)) return null;
    const message = { key };
    if (Object.hasOwn(b.message, "message")) {
      const inner = b.message.message;
      if (!exactKeys(inner, ["audioMessage"])) return null;
      const audio = flat(inner.audioMessage);
      if (!audio) return null;
      message.message = { audioMessage: audio };
    }
    return { message };
  },
  // Só existe se a pessoa ligar de propósito (allowWebhookSet): o destino fica preso ao endereço da Naya e ao segredo no cabeçalho.
  webhook(b, cfg) {
    if (!cfg.webhookOrigin || !exactKeys(b, ["webhook"]) || !isObj(b.webhook)) return null;
    const w = b.webhook;
    if (!exactKeys(w, ["enabled", "url", "headers", "byEvents", "base64", "events"])) return null;
    if (w.enabled !== true || w.byEvents !== false || w.base64 !== false) return null;
    if (typeof w.url !== "string" || w.url !== `${cfg.webhookOrigin}/api/webhooks/gateway`) return null;
    if (!exactKeys(w.headers, ["x-naya-gateway-secret"]) || typeof w.headers["x-naya-gateway-secret"] !== "string") return null;
    const secret = w.headers["x-naya-gateway-secret"];
    if (secret.length < 24 || secret.length > 256 || !/^[A-Za-z0-9_-]+$/.test(secret)) return null;
    if (!Array.isArray(w.events) || w.events.length < 1 || w.events.length > 2 || !w.events.every((e) => e === "MESSAGES_UPSERT" || e === "CONNECTION_UPDATE") || new Set(w.events).size !== w.events.length) return null;
    return { webhook: { enabled: true, url: w.url, headers: { "x-naya-gateway-secret": secret }, byEvents: false, base64: false, events: w.events } };
  },
};

// name: rótulo para o log (nunca o caminho). path: prefixo na Evolution (a instância vem depois). Os limites são por rota.
export const ROUTES = [
  { name: "connectionState", method: "GET", path: "/instance/connectionState", timeoutMs: 10_000, maxResponse: LIMITS.jsonResponse },
  { name: "connect", method: "GET", path: "/instance/connect", timeoutMs: 20_000, maxResponse: LIMITS.jsonResponse }, // QR
  { name: "logout", method: "DELETE", path: "/instance/logout", timeoutMs: 20_000, maxResponse: LIMITS.small },
  { name: "fetchInstances", method: "GET", path: "/instance/fetchInstances", query: "instanceName", timeoutMs: 10_000, maxResponse: LIMITS.jsonResponse },
  { name: "sendText", method: "POST", path: "/message/sendText", body: bodies.sendText, maxBody: LIMITS.small, timeoutMs: 25_000, maxResponse: LIMITS.jsonResponse },
  { name: "sendAudio", method: "POST", path: "/message/sendWhatsAppAudio", body: bodies.sendAudio, maxBody: LIMITS.audio, timeoutMs: 45_000, maxResponse: LIMITS.jsonResponse },
  { name: "sendPresence", method: "POST", path: "/chat/sendPresence", body: bodies.presence, maxBody: LIMITS.small, timeoutMs: (b) => b.delay + 12_000, maxResponse: LIMITS.small },
  { name: "profilePicture", method: "POST", path: "/chat/fetchProfilePictureUrl", body: bodies.profile, maxBody: LIMITS.small, timeoutMs: 20_000, maxResponse: LIMITS.small },
  { name: "downloadMedia", method: "POST", path: "/chat/getBase64FromMediaMessage", body: bodies.media, maxBody: LIMITS.small, timeoutMs: 30_000, maxResponse: LIMITS.mediaResponse },
  { name: "setWebhook", method: "POST", path: "/webhook/set", body: bodies.webhook, maxBody: LIMITS.small, timeoutMs: 20_000, maxResponse: LIMITS.small, optIn: "allowWebhookSet" },
];

const BAD_TARGET = /[^\x21-\x7e]|%|\\|;|#|\/\/|\.\./; // só ASCII visível; sem codificação %, barra invertida, ";", "#", "//" nem ".."

// Resolve a rota pedida. Devolve { route, instance, upstreamPath } ou { status } (404 para qualquer coisa que não esteja liberada: não revela o que existe).
export function resolveRoute(method, target, cfg) {
  const no = { status: 404 };
  if (typeof target !== "string" || target.length > 300 || !target.startsWith("/") || BAD_TARGET.test(target)) return no;
  const [path, query, extra] = target.split("?");
  if (extra !== undefined) return no;
  const parts = path.split("/"); // ["", grupo, rota, instância] ou ["", grupo, rota]
  const segs = parts.slice(1);
  for (const route of ROUTES) {
    if (route.optIn && !cfg[route.optIn]) continue;
    const want = route.path.split("/").slice(1);
    if (route.query) {
      if (segs.length !== want.length || want.some((w, i) => segs[i] !== w)) continue;
      const m = /^instanceName=([A-Za-z0-9_-]{1,64})$/.exec(query ?? "");
      if (!m || route.method !== method || !cfg.instances.has(m[1])) return no;
      return { route, instance: m[1], upstreamPath: `${route.path}?instanceName=${m[1]}` };
    }
    if (segs.length !== want.length + 1 || want.some((w, i) => segs[i] !== w)) continue;
    if (query !== undefined) return no;
    const instance = segs[want.length];
    if (route.method !== method || !NAME.test(instance) || !cfg.instances.has(instance)) return no;
    return { route, instance, upstreamPath: `${route.path}/${instance}` };
  }
  return no;
}

// Valida e REFAZ o corpo (só os campos conhecidos voltam a existir). null = recusado.
export function rebuildBody(route, raw, cfg) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return null; }
  const clean = route.body(parsed, cfg);
  return clean ? { clean, text: JSON.stringify(clean) } : null;
}
