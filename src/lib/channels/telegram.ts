// Adaptador do Telegram (Bot API oficial). Um bot por empresa; o endereço do webhook identifica o canal
// e o Telegram manda a senha secreta no cabeçalho X-Telegram-Bot-Api-Secret-Token.
import { type ChannelAdapter, type Inbound, splitText } from "@/lib/channels/adapter";

const API = "https://api.telegram.org";
type TgResult<T> = { ok: boolean; result?: T; description?: string };

async function call<T>(token: string, method: string, body?: unknown): Promise<TgResult<T>> {
  const res = await fetch(`${API}/bot${token}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(10000),
  });
  return (await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }))) as TgResult<T>;
}

type TgMessage = {
  message_id: number; chat: { id: number; type: string }; from?: { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string };
  text?: string; caption?: string; photo?: unknown[]; document?: unknown;
  voice?: { file_id: string; mime_type?: string; duration?: number }; audio?: { file_id: string; mime_type?: string; duration?: number };
};

export function parseTelegram(body: unknown): Inbound | null {
  const m = (body as { message?: TgMessage } | null)?.message;
  if (!m || !m.from || m.from.is_bot || m.chat.type !== "private") return null; // só conversa direta com pessoas
  const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(" ").trim() || m.from.username || null;
  const kind = m.text !== undefined ? "texto" : m.voice || m.audio ? "audio" : m.photo ? "imagem" : "arquivo";
  const text = (m.text ?? m.caption ?? "").slice(0, 4000);
  // "/start" é o primeiro toque no bot: vira um "oi" para abrir o menu.
  const sound = m.voice ?? m.audio;
  return {
    externalId: `${m.chat.id}:${m.message_id}`, from: { id: String(m.from.id), name }, chatId: String(m.chat.id), kind, text: text.trim() === "/start" ? "oi" : text,
    ...(sound ? { media: { fileId: sound.file_id, mime: sound.mime_type ?? "audio/ogg", seconds: sound.duration } } : {}),
  };
}

export const telegram: ChannelAdapter = {
  kind: "telegram",
  capabilities: { maxText: 4096, buttons: true, audio: true },
  parse: parseTelegram,
  async send({ token }, chatId, msg) {
    let first: number | null = null;
    if (msg.audio) {
      // Voz do Telegram aceita OGG/Opus, MP3 e M4A; outros formatos (webm do Chrome) vão como arquivo de áudio.
      const voice = /ogg|mpeg|mp3|mp4|m4a|aac/.test(msg.audio.mime);
      const form = new FormData();
      form.set("chat_id", chatId);
      form.set(voice ? "voice" : "document", new Blob([msg.audio.data as BlobPart], { type: msg.audio.mime }), msg.audio.filename);
      if (msg.text) form.set("caption", msg.text.slice(0, 1024));
      const res = await fetch(`${API}/bot${token}/${voice ? "sendVoice" : "sendDocument"}`, { method: "POST", body: form, signal: AbortSignal.timeout(20000) });
      const r = (await res.json().catch(() => ({ ok: false }))) as TgResult<{ message_id: number }>;
      if (!r.ok) return { ok: false, error: r.description ?? "Falha ao enviar o áudio" };
      return { ok: true, externalId: r.result ? `${chatId}:${r.result.message_id}` : null };
    }
    if (msg.imageUrl) {
      const caption = msg.text.length <= 1024 ? msg.text : "";
      const r = await call<{ message_id: number }>(token, "sendPhoto", { chat_id: chatId, photo: msg.imageUrl, caption });
      if (!r.ok) return { ok: false, error: r.description ?? "Falha ao enviar a imagem" };
      first = r.result?.message_id ?? null;
      if (caption) return { ok: true, externalId: first === null ? null : `${chatId}:${first}` };
    }
    for (const part of splitText(msg.text, 4096)) {
      const r = await call<{ message_id: number }>(token, "sendMessage", { chat_id: chatId, text: part });
      if (!r.ok) return { ok: false, error: r.description ?? "Falha ao enviar" };
      first ??= r.result?.message_id ?? null;
    }
    return { ok: true, externalId: first === null ? null : `${chatId}:${first}` };
  },
  async download({ token }, fileId) {
    const f = await call<{ file_path?: string; file_size?: number }>(token, "getFile", { file_id: fileId });
    if (!f.ok || !f.result?.file_path || (f.result.file_size ?? 0) > 10 * 1024 * 1024) return null; // até 10 MB
    const res = await fetch(`${API}/file/bot${token}/${f.result.file_path}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) return null;
    const ext = f.result.file_path.split(".").pop()?.toLowerCase() ?? "";
    const mime = ext === "oga" || ext === "ogg" ? "audio/ogg" : ext === "mp3" ? "audio/mpeg" : ext === "m4a" ? "audio/mp4" : res.headers.get("content-type") ?? "audio/ogg";
    return { data: new Uint8Array(await res.arrayBuffer()), mime };
  },
  // Foto de perfil atual (JPEG). O Telegram devolve vários tamanhos: pega o primeiro com pelo menos 160 px (avatar pequeno, arquivo leve).
  async profilePhoto({ token }, userId) {
    const p = await call<{ total_count: number; photos: { file_id: string; width: number; file_size?: number }[][] }>(token, "getUserProfilePhotos", { user_id: Number(userId), limit: 1 });
    const sizes = p.ok ? p.result?.photos?.[0] : undefined;
    const pick = sizes?.find((s) => s.width >= 160) ?? sizes?.[sizes.length - 1];
    if (!pick) return null;
    const f = await call<{ file_path?: string }>(token, "getFile", { file_id: pick.file_id });
    if (!f.ok || !f.result?.file_path) return null;
    const res = await fetch(`${API}/file/bot${token}/${f.result.file_path}`, { signal: AbortSignal.timeout(10000) });
    return res.ok ? { data: new Uint8Array(await res.arrayBuffer()), mime: "image/jpeg" } : null;
  },
  async typing({ token }, chatId) {
    await call(token, "sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => undefined);
  },
};

// Configuração do bot (Configurações → Canais).
export const telegramGetMe = (token: string) => call<{ id: number; username: string; first_name: string }>(token, "getMe");
export const telegramSetWebhook = (token: string, url: string, secret: string) =>
  call<boolean>(token, "setWebhook", { url, secret_token: secret, allowed_updates: ["message"], drop_pending_updates: true });
export const telegramDeleteWebhook = (token: string) => call<boolean>(token, "deleteWebhook", { drop_pending_updates: true });
export const validTelegramToken = (t: string) => /^\d{5,15}:[A-Za-z0-9_-]{30,50}$/.test(t);
