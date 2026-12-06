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

// Objeto "plano" vindo do webhook (chave da mensagem): só valores simples, nomes seguros, tamanho curto.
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

// audioMessage do webhook: a Evolution entrega mediaKey/fileSha256/waveform como "buffer serializado" (objeto {"0":1,"1":2,...}), então aceita árvore
// LIMITADA (profundidade 3, 2000 nós, 1024 itens por lista/objeto, nomes seguros, folhas simples). Cópia refeita: nada além disso passa.
const BAD_KEY = new Set(["__proto__", "constructor", "prototype"]);
function tree(v, depth, st) {
  if (++st.n > 2000) return undefined;
  if (typeof v === "string") return v.length <= 4096 ? v : undefined;
  if (typeof v === "boolean" || v === null) return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (depth >= 3) return undefined;
  if (Array.isArray(v)) {
    if (v.length > 1024) return undefined;
    const out = [];
    for (const item of v) { const t = tree(item, depth + 1, st); if (t === undefined) return undefined; out.push(t); }
    return out;
  }
  if (!isObj(v)) return undefined;
  const keys = Object.keys(v);
  if (keys.length > 1024) return undefined;
  const out = {};
  for (const k of keys) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(k) || BAD_KEY.has(k)) return undefined;
    const t = tree(v[k], depth + 1, st);
    if (t === undefined) return undefined;
    out[k] = t;
  }
  return out;
}
// A Evolution baixa o arquivo pelo endereço que vier aqui: só hosts do WhatsApp/Meta, https, sem usuário nem porta; directPath só como caminho.
const WA_HOST = /(^|\.)(whatsapp\.net|whatsapp\.com|fbcdn\.net)$/i;
function audioOk(a) {
  if (Object.hasOwn(a, "url")) {
    try {
      const u = new URL(a.url);
      if (typeof a.url !== "string" || u.protocol !== "https:" || u.username || u.password || u.port || !WA_HOST.test(u.hostname)) return false;
    } catch { return false; }
  }
  if (Object.hasOwn(a, "directPath") && (typeof a.directPath !== "string" || !/^\/[A-Za-z0-9._~\-/?=&%:+,]{0,1000}$/.test(a.directPath) || a.directPath.includes(".."))) return false;
  return true;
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
      if (!isObj(inner.audioMessage)) return null;
      const audio = tree(inner.audioMessage, 0, { n: 0 });
      if (!audio || !isObj(audio) || !audioOk(audio)) return null;
      message.message = { audioMessage: audio };
    }
    return { message };
  },
  // Só existe se a pessoa ligar de propósito (allowCreate): cria SÓ uma instância da lista liberada, no formato exato que a Naya usa (provision.ts/evolution.ts).
  create(b, cfg) {
    if (!exactKeys(b, ["instanceName", "token", "qrcode", "integration"])) return null;
    if (typeof b.instanceName !== "string" || !NAME.test(b.instanceName) || !cfg.instances.has(b.instanceName)) return null;
    if (typeof b.token !== "string" || !/^[0-9a-f]{48}$/.test(b.token)) return null;
    if (b.qrcode !== false || b.integration !== "WHATSAPP-BAILEYS") return null;
    return { instanceName: b.instanceName, token: b.token, qrcode: false, integration: "WHATSAPP-BAILEYS" };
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
  // QR; com ?number=<10 a 15 dígitos>, código de pareamento (conectar com número de telefone). Nenhum outro parâmetro passa.
  { name: "connect", method: "GET", path: "/instance/connect", optionalQuery: /^number=\d{10,15}$/, timeoutMs: 20_000, maxResponse: LIMITS.jsonResponse },
  { name: "logout", method: "DELETE", path: "/instance/logout", timeoutMs: 20_000, maxResponse: LIMITS.small },
  { name: "fetchInstances", method: "GET", path: "/instance/fetchInstances", query: "instanceName", timeoutMs: 10_000, maxResponse: LIMITS.jsonResponse },
  { name: "sendText", method: "POST", path: "/message/sendText", body: bodies.sendText, maxBody: LIMITS.small, timeoutMs: 25_000, maxResponse: LIMITS.jsonResponse },
  { name: "sendAudio", method: "POST", path: "/message/sendWhatsAppAudio", body: bodies.sendAudio, maxBody: LIMITS.audio, timeoutMs: 45_000, maxResponse: LIMITS.jsonResponse },
  { name: "sendPresence", method: "POST", path: "/chat/sendPresence", body: bodies.presence, maxBody: LIMITS.small, timeoutMs: (b) => b.delay + 12_000, maxResponse: LIMITS.small },
  { name: "profilePicture", method: "POST", path: "/chat/fetchProfilePictureUrl", body: bodies.profile, maxBody: LIMITS.small, timeoutMs: 20_000, maxResponse: LIMITS.small },
  { name: "downloadMedia", method: "POST", path: "/chat/getBase64FromMediaMessage", body: bodies.media, maxBody: LIMITS.small, timeoutMs: 30_000, maxResponse: LIMITS.mediaResponse },
  // noInstance: a instância não vai no caminho; o corpo (create) só aceita as instâncias liberadas.
  { name: "createInstance", method: "POST", path: "/instance/create", body: bodies.create, maxBody: LIMITS.small, timeoutMs: 20_000, maxResponse: LIMITS.jsonResponse, optIn: "allowCreate", noInstance: true },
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
    if (route.noInstance) {
      if (segs.length !== want.length || want.some((w, i) => segs[i] !== w)) continue;
      if (query !== undefined || route.method !== method) return no;
      return { route, instance: null, upstreamPath: route.path };
    }
    if (route.query) {
      if (segs.length !== want.length || want.some((w, i) => segs[i] !== w)) continue;
      const m = /^instanceName=([A-Za-z0-9_-]{1,64})$/.exec(query ?? "");
      if (!m || route.method !== method || !cfg.instances.has(m[1])) return no;
      return { route, instance: m[1], upstreamPath: `${route.path}?instanceName=${m[1]}` };
    }
    if (segs.length !== want.length + 1 || want.some((w, i) => segs[i] !== w)) continue;
    if (query !== undefined && !(route.optionalQuery && route.optionalQuery.test(query))) return no;
    const instance = segs[want.length];
    if (route.method !== method || !NAME.test(instance) || !cfg.instances.has(instance)) return no;
    return { route, instance, upstreamPath: `${route.path}/${instance}${query !== undefined ? `?${query}` : ""}` };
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
