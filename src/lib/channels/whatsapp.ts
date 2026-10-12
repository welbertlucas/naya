// Adaptador do WhatsApp (Cloud API oficial da Meta). Um número por canal: channels.external_id guarda o Phone Number ID.
// O app da Naya na Meta tem um webhook só (/api/webhooks/whatsapp); o Phone Number ID dentro do aviso diz de qual empresa é.
// A Meta assina o corpo com a chave secreta do app (META_APP_SECRET) no cabeçalho X-Hub-Signature-256.
import { createHmac, timingSafeEqual } from "node:crypto";
import { type ChannelAdapter, type ChannelAuth, type Inbound, type SendFailure, splitText } from "@/lib/channels/adapter";
import type { DeliveryStatus } from "@/lib/core-rules";
import { linkSigningSecret, linkVerifySecrets } from "@/lib/link-secret";
import { normalizeBrPhone } from "@/lib/phone";

const GRAPH = "https://graph.facebook.com/v25.0";

type GraphResult<T> = { ok: true; data: T } | { ok: false; error: string; reason?: SendFailure };
type GraphError = { error?: { message?: string; code?: number; error_data?: { details?: string } } };

// Códigos da Meta para "fora da janela de 24h": 131047 (mensagem de reengajamento) e 470 (código antigo do mesmo caso).
const META_WINDOW_CODES = new Set([131047, 470]);

// Classifica a falha pelo código numérico e pelo status HTTP, nunca pelo texto do erro.
export function classifyMetaFailure(httpStatus: number | null, code: number | null | undefined): SendFailure | undefined {
  if (code !== null && code !== undefined && META_WINDOW_CODES.has(code)) return "window";
  if (httpStatus === 429 || (httpStatus !== null && httpStatus >= 500)) return "transient";
  return undefined; // 4xx e demais: definitivo
}

async function graph<T>(token: string, path: string, init: { method?: string; json?: unknown; form?: FormData } = {}): Promise<GraphResult<T>> {
  const res = await fetch(path.startsWith("https://") ? path : `${GRAPH}/${path}`, {
    method: init.method ?? (init.json || init.form ? "POST" : "GET"),
    headers: { authorization: `Bearer ${token}`, ...(init.json ? { "content-type": "application/json" } : {}) },
    body: init.form ?? (init.json ? JSON.stringify(init.json) : undefined),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (!res) return { ok: false, error: "A Meta não respondeu", reason: "uncertain" }; // pode ter chegado até a Meta: nunca reenviar sozinho
  const data = (await res.json().catch(() => ({}))) as T & GraphError;
  if (res.ok && !data.error) return { ok: true, data };
  const e = data.error;
  const reason = classifyMetaFailure(res.status, e?.code);
  return { ok: false, error: e ? `${e.code ?? res.status}: ${e.error_data?.details ?? e.message ?? "erro"}` : `HTTP ${res.status}`, ...(reason ? { reason } : {}) };
}

// Mensagens que chegam -----------------------------------------------------------------------
type WaContact = { wa_id?: string; user_id?: string; profile?: { name?: string } };
type WaMessage = {
  id?: string; from?: string; from_user_id?: string; type?: string;
  text?: { body?: string }; button?: { text?: string }; interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  audio?: { id?: string; mime_type?: string }; image?: { caption?: string }; video?: { caption?: string }; document?: { caption?: string };
};
type WaStatus = { id?: string; status?: string; errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[] };
type WaValue = { metadata?: { phone_number_id?: string }; contacts?: WaContact[]; messages?: WaMessage[]; statuses?: WaStatus[] };

export type WaDelivery = { externalId: string; status: DeliveryStatus; error: string | null };
export type WaBatch = { phoneNumberId: string; messages: Inbound[]; statuses: WaDelivery[] };

const STATUS: Record<string, DeliveryStatus> = { sent: "enviada", delivered: "entregue", read: "lida", played: "lida", failed: "falhou" };

export function parseWhatsAppMessage(m: WaMessage, contacts: WaContact[] = []): Inbound | null {
  // Quem mandou: o número (wa_id). Contas com nome de usuário podem vir só com o id de usuário da Meta.
  const who = m.from || m.from_user_id;
  if (!who || !m.id || !m.type) return null;
  const contact = contacts.find((c) => (m.from && c.wa_id === m.from) || (m.from_user_id && c.user_id === m.from_user_id));
  let kind: Inbound["kind"] = "arquivo", text = "";
  if (m.type === "text") { kind = "texto"; text = m.text?.body ?? ""; }
  else if (m.type === "button") { kind = "texto"; text = m.button?.text ?? ""; }
  else if (m.type === "interactive") { kind = "texto"; text = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? ""; }
  else if (m.type === "audio") kind = "audio";
  else if (m.type === "image" || m.type === "sticker") { kind = "imagem"; text = m.image?.caption ?? ""; }
  else if (m.type === "reaction" || m.type === "system" || m.type === "unsupported") return null; // emoji numa mensagem, avisos da Meta: nada a responder
  else text = m.video?.caption ?? m.document?.caption ?? "";
  if (kind === "texto" && !text.trim()) return null;
  return {
    externalId: m.id, from: { id: who, name: contact?.profile?.name?.trim() || null, phone: normalizeBrPhone(m.from) }, chatId: who, kind, text: text.slice(0, 4000),
    ...(m.type === "audio" && m.audio?.id ? { media: { fileId: m.audio.id, mime: m.audio.mime_type ?? "audio/ogg" } } : {}),
  };
}

// Um aviso da Meta pode trazer várias mensagens e situações de entrega, de um ou mais números.
export function parseWhatsApp(body: unknown): WaBatch[] {
  const b = body as { object?: string; entry?: { changes?: { field?: string; value?: WaValue }[] }[] } | null;
  if (b?.object !== "whatsapp_business_account" || !Array.isArray(b.entry)) return [];
  const out: WaBatch[] = [];
  for (const entry of b.entry) {
    for (const change of entry.changes ?? []) {
      const v = change.value;
      const phoneNumberId = v?.metadata?.phone_number_id;
      if (change.field !== "messages" || !v || !phoneNumberId) continue;
      const messages = (v.messages ?? []).map((m) => parseWhatsAppMessage(m, v.contacts)).filter((m): m is Inbound => !!m);
      const statuses = (v.statuses ?? []).flatMap((s): WaDelivery[] => {
        const status = STATUS[s.status ?? ""];
        if (!s.id || !status) return [];
        const e = s.errors?.[0];
        return [{ externalId: s.id, status, error: e ? `${e.code ?? "?"} ${e.title ?? ""}${e.error_data?.details ? `: ${e.error_data.details}` : ""}`.trim() : null }];
      });
      if (messages.length || statuses.length) out.push({ phoneNumberId, messages, statuses });
    }
  }
  return out;
}

// Assinatura da Meta: HMAC-SHA256 do corpo original com a chave secreta do app.
export function validWhatsAppSignature(raw: Uint8Array | string, header: string | null, appSecret: string) {
  const got = (header ?? "").replace(/^sha256=/, "");
  const want = createHmac("sha256", appSecret).update(raw).digest("hex");
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

// Senha que a Meta manda uma vez ao cadastrar o webhook. Derivada da chave de link (NAYA_LINK_SECRET, ou NAYA_SECRET): não precisa de outra variável.
const verifyTokenFor = (raw: string) => createHmac("sha256", raw).update("naya-whatsapp-webhook").digest("hex").slice(0, 32);
// A que a tela mostra ao dono para cadastrar na Meta.
export function whatsappVerifyToken() {
  const raw = linkSigningSecret();
  return raw ? verifyTokenFor(raw) : null;
}
// As que o webhook aceita ao ser verificado: a atual e a derivada da NAYA_SECRET, para o cadastro antigo seguir valendo na transição.
export const whatsappVerifyTokens = () => linkVerifySecrets().map(verifyTokenFor);

// Envio ----------------------------------------------------------------------------------------
// O WhatsApp aceita áudio em OGG/Opus, MP3, M4A/AAC e AMR; o webm do gravador do Chrome não.
const WA_AUDIO = /ogg|mpeg|mp3|mp4|m4a|aac|amr/;

async function post(auth: ChannelAuth, to: string, content: Record<string, unknown>) {
  if (!auth.account) return { ok: false as const, error: "Canal sem Phone Number ID" };
  const r = await graph<{ messages?: { id: string }[] }>(auth.token, `${auth.account}/messages`, { json: { messaging_product: "whatsapp", recipient_type: "individual", to, ...content } });
  return r.ok ? { ok: true as const, id: r.data.messages?.[0]?.id ?? null } : r;
}

export const whatsapp: ChannelAdapter = {
  kind: "whatsapp",
  capabilities: { maxText: 4096, buttons: false, audio: true },
  parse: (body) => parseWhatsApp(body)[0]?.messages[0] ?? null,
  async send(auth, chatId, msg) {
    let first: string | null = null;
    let text = msg.text;
    if (msg.audio) {
      if (!WA_AUDIO.test(msg.audio.mime)) return { ok: false, error: "O WhatsApp não aceita este formato de áudio" };
      const form = new FormData();
      form.set("messaging_product", "whatsapp");
      form.set("type", msg.audio.mime.split(";")[0]);
      form.set("file", new Blob([msg.audio.data as BlobPart], { type: msg.audio.mime.split(";")[0] }), msg.audio.filename);
      const up = await graph<{ id: string }>(auth.token, `${auth.account}/media`, { form });
      if (!up.ok) return { ok: false, error: `Falha ao enviar o áudio (${up.error})`, ...(up.reason ? { reason: up.reason } : {}) };
      const r = await post(auth, chatId, { type: "audio", audio: { id: up.data.id } });
      if (!r.ok) return { ok: false, error: r.error, ...("reason" in r && r.reason ? { reason: r.reason } : {}) };
      first = r.id; // áudio no WhatsApp não tem legenda: o texto vai logo depois
    }
    if (msg.imageUrl) {
      const caption = text.length <= 1024 ? text : "";
      const r = await post(auth, chatId, { type: "image", image: { link: msg.imageUrl, ...(caption ? { caption } : {}) } });
      if (!r.ok) return { ok: false, error: r.error, ...("reason" in r && r.reason ? { reason: r.reason } : {}) };
      first ??= r.id;
      if (caption) text = "";
    }
    for (const part of text ? splitText(text, 4096) : []) {
      const r = await post(auth, chatId, { type: "text", text: { body: part, preview_url: true } });
      if (!r.ok) return { ok: false, error: r.error, ...("reason" in r && r.reason ? { reason: r.reason } : {}) };
      first ??= r.id;
    }
    return { ok: true, externalId: first };
  },
  // O "digitando" do WhatsApp precisa do id da mensagem recebida; por enquanto, sem ele.
  async typing() {}, // sem efeito: ver "presence" abaixo
  // API oficial: só "digitando". POST /{phone-number-id}/messages com status "read" + typing_indicator {type: "text"} sobre a mensagem recebida. Efeitos que a Meta impõe:
  // marca a mensagem como lida e o indicador dura até ~25 s ou até a resposta sair, sem como cancelar. Gravando áudio NÃO existe na API oficial: não é simulado.
  presence: {
    modes: ["composing"],
    async start(auth, _chatId, mode, o) {
      if (mode !== "composing" || !auth.account || !o.messageId) return false;
      const r = await graph(auth.token, `${auth.account}/messages`, { json: { messaging_product: "whatsapp", status: "read", message_id: o.messageId, typing_indicator: { type: "text" } } });
      return r.ok;
    },
  },
  async download(auth, mediaId) {
    const info = await graph<{ url?: string; mime_type?: string; file_size?: number }>(auth.token, mediaId);
    if (!info.ok || !info.data.url || (info.data.file_size ?? 0) > 10 * 1024 * 1024) return null; // até 10 MB
    const res = await fetch(info.data.url, { headers: { authorization: `Bearer ${auth.token}` }, signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (!res?.ok) return null;
    return { data: new Uint8Array(await res.arrayBuffer()), mime: (info.data.mime_type ?? "audio/ogg").split(";")[0] };
  },
};

// Conexão (Configurações → Canais) -----------------------------------------------------------
export const whatsappPhoneInfo = (token: string, phoneNumberId: string) =>
  graph<{ display_phone_number?: string; verified_name?: string }>(token, `${phoneNumberId}?fields=display_phone_number,verified_name`);
// Liga o app da Naya à conta do WhatsApp Business, para os avisos de mensagem chegarem no webhook.
export const whatsappSubscribe = (token: string, wabaId: string) => graph<{ success?: boolean }>(token, `${wabaId}/subscribed_apps`, { method: "POST" });
export const validWhatsAppId = (id: string) => /^\d{8,20}$/.test(id);
export const validWhatsAppToken = (t: string) => /^EAA[A-Za-z0-9]{40,600}$/.test(t);
