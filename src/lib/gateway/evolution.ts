// Driver da Evolution API (F44): único lugar que conhece as rotas, o cabeçalho e o formato de resposta/webhook dela.
// O QR é segredo: vive só na memória da requisição, nunca entra em log, erro, banco nem analytics. Erros trazem só um motivo curto ou o código HTTP
// (nunca URL, chave, token nem corpo da resposta).
import { type DriverResult, type Fetch, type GatewayAccess, type GatewayAdmin, type GatewayConnectionInfo, type GatewayDriver, type GatewayWebhook, type GatewayWebhookConfig, type PairingResult } from "@/lib/gateway/driver";
import { parseEvolutionMessage } from "@/lib/gateway/evolution-parser";

const NAME = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_BODY = 1_000_000;
const MAX_PHOTO = 1048576; // o limite do bucket das fotos (contact-photo.ts)
const MAX_MEDIA = 10 * 1024 * 1024; // até 10 MB, como no WhatsApp oficial
const MAX_MEDIA_RESPONSE = Math.ceil((MAX_MEDIA * 4) / 3) + 64 * 1024; // o base64 é um terço maior que o arquivo, mais o JSON em volta
const GATEWAY_AUDIO = /ogg|mpeg|mp3|mp4|m4a|aac|amr/; // a Evolution reconverte para OGG/Opus (mensagem de voz) com o ffmpeg dela
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

// Lê o corpo da resposta e PARA ao passar do limite (não carrega um arquivo enorme na memória só para depois recusar).
async function readLimited(res: Response, max: number): Promise<string | null> {
  if (Number(res.headers.get("content-length") ?? 0) > max) { await res.body?.cancel().catch(() => undefined); return null; }
  if (!res.body) return res.text();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => undefined); return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// Único caminho HTTP até a Evolution. strict: corpo que não é JSON vira erro (conexão); sem strict, vira "sem dados" (envio e mídia).
async function http(f: Fetch, method: "GET" | "POST" | "DELETE", url: string, key: string, body?: unknown, o: { maxBytes?: number; strict?: boolean; timeoutMs?: number } = {}): Promise<DriverResult<Record<string, unknown>>> {
  const res = await f(url, {
    method, headers: { apikey: key, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(o.timeoutMs ?? 20000), cache: "no-store",
  }).catch(() => null);
  if (!res) return { ok: false, error: "O gateway do WhatsApp não respondeu", reason: "uncertain" }; // pode ter chegado ao gateway: nunca reenviar sozinho
  if (!res.ok) { await res.body?.cancel().catch(() => undefined); return { ok: false, error: `Gateway do WhatsApp: HTTP ${res.status}`, ...(res.status === 429 || res.status >= 500 ? { reason: "transient" as const } : {}) }; }
  const text = await readLimited(res, o.maxBytes ?? MAX_BODY).catch(() => null);
  if (text === null) return { ok: false, error: "Resposta do gateway do WhatsApp grande demais" };
  try { const j = JSON.parse(text); return { ok: true, data: Array.isArray(j) ? { items: j } : obj(j) ?? {} }; } catch { return o.strict ? { ok: false, error: "Resposta inválida do gateway do WhatsApp" } : { ok: true, data: {} }; }
}

const base = (u: string) => u.replace(/\/+$/, "");
const validAccess = (a: GatewayAccess) => /^https?:\/\//.test(a.baseUrl) && NAME.test(a.instance) && a.token.length >= 16;
const call = (f: Fetch, a: GatewayAccess, path: string, body: unknown, maxBytes?: number) => http(f, "POST", `${base(a.baseUrl)}${path}/${a.instance}`, a.token, body, { maxBytes });
const sentId = (data: Record<string, unknown>) => {
  const id = obj(data.key)?.id;
  return typeof id === "string" && id ? `evolution:${id}` : null;
};

// A referência do parser (chave + audioMessage do webhook) só é usada se for da própria mensagem; qualquer outra coisa: sem referência.
function mediaRef(ref: unknown, fileId: string): { key: Record<string, unknown>; message: { audioMessage: Record<string, unknown> } } | null {
  const r = obj(ref), key = obj(r?.key), audio = obj(obj(r?.message)?.audioMessage);
  return key && audio && key.id === fileId ? { key, message: { audioMessage: audio } } : null;
}

const stateName = (raw: string) => (raw === "open" ? "conectado" : raw === "connecting" ? "conectando" : raw === "close" ? "desconectado" : "desconhecido") as "conectado" | "conectando" | "desconectado" | "desconhecido";
async function stateOf(f: Fetch, a: GatewayAccess) {
  const r = await http(f, "GET", `${base(a.baseUrl)}/instance/connectionState/${a.instance}`, a.token, undefined, { strict: true });
  return r.ok ? ({ ok: true, data: { state: stateName(String(obj(r.data.instance)?.state ?? r.data.state ?? "")) } } as const) : r;
}
// JID do próprio número (ex.: 5511999990000@s.whatsapp.net, às vezes com :dispositivo) -> só os dígitos; qualquer outro formato (grupo, lid...) não vale.
const phoneFrom = (jid: unknown) => (typeof jid === "string" ? /^(\d{8,15})(?::\d+)?@s\.whatsapp\.net$/.exec(jid)?.[1] ?? null : null);

export const evolutionDriver: GatewayDriver = {
  name: "evolution",
  idPrefix: "evolution:",

  parseWebhook(body) {
    const b = obj(body);
    const name = String(b?.event ?? "").toLowerCase().replace(/_/g, ".");
    const event = name === "messages.upsert" ? "message" : name === "connection.update" ? "connection" : "other";
    const instance = typeof b?.instance === "string" ? b.instance : null;
    let connection: GatewayWebhook["connection"] = null;
    if (event === "connection") {
      const data = obj(b?.data), raw = data?.state, code = Number(data?.statusReason);
      connection = { state: raw === "open" ? "conectado" : raw === "connecting" ? "conectando" : raw === "close" ? "desconectado" : "desconhecido", reason: Number.isFinite(code) && data?.statusReason !== null && data?.statusReason !== "" ? code : null };
    }
    return { instance, event, message: event === "message" ? parseEvolutionMessage(body, { includeFromMe: true }) : null, connection };
  },

  async sendText(a, chatId, text, f = fetch) {
    if (!validAccess(a)) return { ok: false, error: "Credencial do gateway inválida" };
    const r = await call(f, a, "/message/sendText", { number: chatId, text });
    return r.ok ? { ok: true, data: { externalId: sentId(r.data) } } : r;
  },

  // Mensagem de voz: base64 puro (sem "data:").
  async sendVoice(a, chatId, audio, f = fetch) {
    if (!validAccess(a)) return { ok: false, error: "Credencial do gateway inválida" };
    if (!GATEWAY_AUDIO.test(audio.mime)) return { ok: false, error: "O WhatsApp não aceita este formato de áudio" };
    if (audio.data.byteLength === 0 || audio.data.byteLength > MAX_MEDIA) return { ok: false, error: "Áudio vazio ou grande demais para o WhatsApp" };
    const r = await call(f, a, "/message/sendWhatsAppAudio", { number: chatId, audio: Buffer.from(audio.data).toString("base64") });
    return r.ok ? { ok: true, data: { externalId: sentId(r.data) } } : r;
  },

  // Foto de perfil: a Evolution devolve só a URL (CDN do WhatsApp); a Naya baixa o arquivo. A URL vem do gateway e NÃO é confiável: só https, só hosts do WhatsApp/Meta, até 1 MB.
  async profilePicture(a, chatId, f = fetch) {
    if (!validAccess(a)) return null;
    const r = await call(f, a, "/chat/fetchProfilePictureUrl", { number: chatId });
    const raw = r.ok ? (r.data.profilePictureUrl ?? r.data.profilePicUrl ?? r.data.picture) : null;
    if (typeof raw !== "string") return null;
    let url: URL;
    try { url = new URL(raw); } catch { return null; }
    if (url.protocol !== "https:" || url.username || url.password || !/(^|\.)(whatsapp\.net|fbcdn\.net|whatsapp\.com)$/i.test(url.hostname)) return null;
    const res = await f(url.toString(), { signal: AbortSignal.timeout(8000), cache: "no-store", redirect: "error" }).catch(() => null);
    if (!res || !res.ok) { await res?.body?.cancel().catch(() => undefined); return null; }
    if (Number(res.headers.get("content-length") ?? 0) > MAX_PHOTO) { await res.body?.cancel().catch(() => undefined); return null; }
    const data = new Uint8Array(await res.arrayBuffer().catch(() => new ArrayBuffer(0)));
    const mime = (res.headers.get("content-type") ?? "image/jpeg").split(";")[0].trim();
    return data.byteLength > 0 && data.byteLength <= MAX_PHOTO && /^image\//.test(mime) ? { data, mime } : null;
  },

  async sendPresence(a, chatId, presence, durationMs, f = fetch) {
    if (!validAccess(a)) return { ok: false, error: "Credencial do gateway inválida" };
    const delay = Math.max(0, Math.round(durationMs));
    const r = await http(f, "POST", `${base(a.baseUrl)}/chat/sendPresence/${a.instance}`, a.token, { number: chatId, presence, delay }, { timeoutMs: delay + 10000 });
    return r.ok ? { ok: true, data: {} } : r;
  },

  async downloadMedia(a, fileId, media, f = fetch) {
    if (!validAccess(a)) return null;
    const r = await call(f, a, "/chat/getBase64FromMediaMessage", { message: mediaRef(media?.ref, fileId) ?? { key: { id: fileId } } }, MAX_MEDIA_RESPONSE);
    const b64 = r.ok && typeof r.data.base64 === "string" ? r.data.base64.replace(/^data:[^,]*,/, "") : "";
    if (!b64 || b64.length > (MAX_MEDIA * 4) / 3 + 8) return null;
    const mime = (r.ok && typeof r.data.mimetype === "string" ? r.data.mimetype : "audio/ogg").split(";")[0].trim();
    return { data: new Uint8Array(Buffer.from(b64, "base64")), mime };
  },

  // Estado da conexão: "open" = conectado, "connecting" = aguardando pareamento ou reconectando, o resto = desconectado.
  async connectionState(a, f = fetch) {
    if (!validAccess(a)) return { ok: false, error: "Credencial do gateway inválida" };
    return stateOf(f, a);
  },

  // Logout de verdade no WhatsApp (DELETE /instance/logout): a Evolution desvincula o aparelho e limpa a sessão, mas a instância e o token continuam (reconectar = connect de novo).
  // Se ela recusar porque já não está conectada (400), confere o estado: desconectado vale como sucesso.
  async logout(a, f = fetch) {
    if (!validAccess(a)) return { ok: false, error: "Credencial do gateway inválida" };
    const r = await http(f, "DELETE", `${base(a.baseUrl)}/instance/logout/${a.instance}`, a.token);
    if (r.ok) return { ok: true, data: { alreadyDisconnected: false } };
    const s = await stateOf(f, a);
    return s.ok && s.data.state === "desconectado" ? { ok: true, data: { alreadyDisconnected: true } } : r;
  },

  // Número da sessão: ownerJid da instância (a Evolution grava quando a conexão abre). Com o token da instância, fetchInstances só devolve a própria. Resposta com o resto
  // dos dados da instância (inclusive o token): daqui sai somente o número.
  async connectionInfo(a, f = fetch): Promise<DriverResult<GatewayConnectionInfo>> {
    if (!validAccess(a)) return { ok: false, error: "Credencial do gateway inválida" };
    const r = await http(f, "GET", `${base(a.baseUrl)}/instance/fetchInstances?instanceName=${encodeURIComponent(a.instance)}`, a.token, undefined, { strict: true, timeoutMs: 4000 });
    if (!r.ok) return r;
    const items = Array.isArray(r.data.items) ? r.data.items : [r.data];
    const mine = items.map(obj).find((i) => i && (i.name === a.instance || obj(i.instance)?.instanceName === a.instance));
    return { ok: true, data: { phone: phoneFrom(mine?.ownerJid) } };
  },

  // Pede um QR novo. Devolve a imagem como data URL (png) só em memória, com o count de QRs da Evolution; se já estiver conectada, avisa em vez de gerar.
  async connect(a, f = fetch) {
    if (!validAccess(a)) return { ok: false, error: "Credencial do gateway inválida" };
    const r = await http(f, "GET", `${base(a.baseUrl)}/instance/connect/${a.instance}`, a.token, undefined, { strict: true });
    if (!r.ok) return r;
    const b64 = typeof r.data.base64 === "string" ? r.data.base64.replace(/^data:image\/png;base64,/, "") : "";
    // A Evolution responde 200 com { error: true, message } quando falha; a mensagem dela não é repassada.
    if (r.data.error === true) return { ok: false, error: "O gateway do WhatsApp recusou o pedido de conexão" };
    if (/^[A-Za-z0-9+/=]{20,}$/.test(b64)) {
      const n = r.data.count;
      return { ok: true, data: { status: "waiting_qr", qr: `data:image/png;base64,${b64}`, ...(typeof n === "number" && Number.isInteger(n) && n >= 0 ? { count: n } : {}) } };
    }
    if (obj(r.data.instance)?.state === "open") return { ok: true, data: { status: "connected" } };
    return { ok: false, error: "O gateway ainda não gerou o QR. Tente de novo em instantes" };
  },

  // Pareamento por código (Evolution 2.3.7, conferido no código da versão fixada): o número só é usado quando a instância está "close"; com um QR em andamento
  // ("connecting") ela ignora o número e devolve o QR. Por isso, antes de começar, um pareamento por QR em andamento é encerrado (logout), sem tentar de novo sozinho.
  // O código chega um pouco depois do primeiro QR (a Evolution espera 1 s) e é renovado a cada QR novo: lê de novo, no máximo 3 vezes, e devolve o atual.
  async pairingCode(a, phone, f = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
    if (!validAccess(a)) return { ok: false, error: "Credencial do gateway inválida" };
    if (phone !== null && !/^\d{10,15}$/.test(phone)) return { ok: false, error: "Número de telefone inválido" };
    const read = async (number: string | null): Promise<DriverResult<PairingResult | null>> => {
      const r = await http(f, "GET", `${base(a.baseUrl)}/instance/connect/${a.instance}${number ? `?number=${number}` : ""}`, a.token, undefined, { strict: true });
      if (!r.ok) return r;
      if (r.data.error === true) return { ok: false, error: "O gateway do WhatsApp recusou o pedido de conexão" };
      if (obj(r.data.instance)?.state === "open") return { ok: true, data: { status: "connected" } };
      const raw = r.data.pairingCode ?? obj(r.data.qrcode)?.pairingCode;
      const code = typeof raw === "string" ? raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase() : "";
      return { ok: true, data: /^[A-Z0-9]{8}$/.test(code) ? { status: "waiting_code", code } : null };
    };
    const s = await stateOf(f, a);
    if (!s.ok) return s;
    if (s.data.state === "conectado") return { ok: true, data: { status: "connected" } };
    if (phone === null) {
      if (s.data.state !== "conectando") return { ok: false, error: "Nenhum pareamento em andamento" };
      const r = await read(null);
      if (!r.ok) return r;
      return r.data ? { ok: true, data: r.data } : { ok: false, error: "O gateway ainda não gerou o código. Tente de novo em instantes" };
    }
    if (s.data.state === "conectando") {
      await http(f, "DELETE", `${base(a.baseUrl)}/instance/logout/${a.instance}`, a.token);
      const again = await stateOf(f, a);
      if (!again.ok) return again;
      if (again.data.state === "conectado") return { ok: true, data: { status: "connected" } };
      if (again.data.state !== "desconectado") return { ok: false, error: "Um QR Code ainda está ativo. Aguarde alguns minutos e tente de novo" };
    }
    let r = await read(phone);
    for (let i = 0; i < 3 && r.ok && r.data === null; i++) { await wait(1500); r = await read(null); }
    if (!r.ok) return r;
    return r.data ? { ok: true, data: r.data } : { ok: false, error: "O gateway ainda não gerou o código. Tente de novo em instantes" };
  },

  // Cria a instância (sem QR na resposta: o QR é pedido à parte, por connect) com o token da instância escolhido pela Naya.
  // Idempotente: antes de criar, confere se a instância já existe com ESTE token (connectionState); se sim, reaproveita. Se o nome existe com outro token,
  // a Evolution recusa a criação (403) e o erro diz só que o nome está em uso.
  async createInstance(a: GatewayAdmin, f = fetch) {
    if (!validAccess(a) || !a.adminKey) return { ok: false, error: "Dados da instância inválidos" };
    const mine = await http(f, "GET", `${base(a.baseUrl)}/instance/connectionState/${a.instance}`, a.token, undefined, { strict: true });
    if (mine.ok) return { ok: true, data: { instance: a.instance, created: false } };
    const r = await http(f, "POST", `${base(a.baseUrl)}/instance/create`, a.adminKey, { instanceName: a.instance, token: a.token, qrcode: false, integration: "WHATSAPP-BAILEYS" }, { strict: true });
    if (r.ok) return { ok: true, data: { instance: a.instance, created: true } };
    if (!r.error.endsWith("HTTP 403")) return r;
    // Nome em uso: se agora a instância responde com ESTE token, foi uma chamada simultânea nossa que a criou (reaproveita); senão é de outra instância.
    const again = await http(f, "GET", `${base(a.baseUrl)}/instance/connectionState/${a.instance}`, a.token, undefined, { strict: true });
    return again.ok ? { ok: true, data: { instance: a.instance, created: false } } : { ok: false, error: "O nome da instância já está em uso no gateway por outra instância" };
  },

  async setWebhook(a, w: GatewayWebhookConfig, f = fetch) {
    if (!validAccess(a)) return { ok: false, error: "Credencial do gateway inválida" };
    if (!/^https?:\/\//.test(w.url) || w.secret.length < 24 || w.events.length === 0) return { ok: false, error: "Dados do webhook inválidos" };
    const names = { message: "MESSAGES_UPSERT", connection: "CONNECTION_UPDATE" } as const;
    const events = [...new Set(w.events.map((e) => names[e]))];
    const r = await call(f, a, "/webhook/set", { webhook: { enabled: true, url: w.url, headers: { "x-naya-gateway-secret": w.secret }, byEvents: false, base64: false, events } });
    return r.ok ? { ok: true, data: { configured: true } } : r;
  },
};
