// Adaptador do WhatsApp pela conexão NÃO oficial (gateway Evolution API, uma instância por empresa, pareada por QR).
// Sem janela de 24h e sem modelos aprovados. O canal oficial da Meta continua em whatsapp.ts e não muda.
// A credencial do canal (tabela secrets, name "bot_token", cifrada) é um JSON { baseUrl, instance, token }; o token é o da
// INSTÂNCIA (a chave de administração do gateway nunca passa por aqui).
import { type ChannelAdapter, type ChannelAuth, splitText } from "@/lib/channels/adapter";
import { parseEvolutionMessage } from "@/lib/channels/evolution-gateway";

export type GatewayCreds = { baseUrl: string; instance: string; token: string };

export function parseGatewayCreds(raw: string | null | undefined): GatewayCreds | null {
  try {
    const j = JSON.parse(raw ?? "") as Partial<GatewayCreds>;
    if (typeof j.baseUrl !== "string" || typeof j.instance !== "string" || typeof j.token !== "string") return null;
    if (!/^https?:\/\//.test(j.baseUrl) || !/^[A-Za-z0-9_-]{1,64}$/.test(j.instance) || j.token.length < 16) return null;
    return { baseUrl: j.baseUrl.replace(/\/+$/, ""), instance: j.instance, token: j.token };
  } catch {
    return null;
  }
}

type CallResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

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

// Erros voltam sem URL, token nem texto do cliente: só o código HTTP.
async function call(c: GatewayCreds, path: string, body: unknown, maxBytes = 1_000_000): Promise<CallResult> {
  const res = await fetch(`${c.baseUrl}${path}/${c.instance}`, {
    method: "POST", headers: { apikey: c.token, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
  }).catch(() => null);
  if (!res) return { ok: false, error: "O gateway do WhatsApp não respondeu" };
  const text = await readLimited(res, maxBytes).catch(() => null);
  if (text === null) return { ok: false, error: "Resposta do gateway do WhatsApp grande demais" };
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(text) as Record<string, unknown>; } catch { /* corpo que não é JSON: sem dados */ }
  return res.ok ? { ok: true, data } : { ok: false, error: `Gateway do WhatsApp: HTTP ${res.status}` };
}

// A referência do parser (chave + audioMessage do webhook) só é usada se for da própria mensagem; qualquer outra coisa: sem referência.
function mediaRef(ref: unknown, fileId: string): { key: Record<string, unknown>; message: { audioMessage: Record<string, unknown> } } | null {
  const o = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const r = o(ref), key = o(r?.key), audio = o(o(r?.message)?.audioMessage);
  return key && audio && key.id === fileId ? { key, message: { audioMessage: audio } } : null;
}

const MAX_MEDIA = 10 * 1024 * 1024; // até 10 MB, como no WhatsApp oficial
const GATEWAY_AUDIO = /ogg|mpeg|mp3|mp4|m4a|aac|amr/; // a Evolution reconverte para OGG/Opus (mensagem de voz) com o ffmpeg dela

// Mensagem de voz pela Evolution: base64 puro (sem "data:"). Erros só com o motivo curto ou o código HTTP: nunca token, endereço nem bytes.
async function sendVoice(c: GatewayCreds, chatId: string, audio: { data: Uint8Array; mime: string }): Promise<{ ok: true; id: string | null } | { ok: false; error: string }> {
  if (!GATEWAY_AUDIO.test(audio.mime)) return { ok: false, error: "O WhatsApp não aceita este formato de áudio" };
  if (audio.data.byteLength === 0 || audio.data.byteLength > MAX_MEDIA) return { ok: false, error: "Áudio vazio ou grande demais para o WhatsApp" };
  const r = await call(c, "/message/sendWhatsAppAudio", { number: chatId, audio: Buffer.from(audio.data).toString("base64") });
  if (!r.ok) return { ok: false, error: r.error };
  const id = (r.data.key as { id?: unknown } | undefined)?.id;
  return { ok: true, id: typeof id === "string" && id ? `evolution:${id}` : null };
}
const MAX_MEDIA_RESPONSE = Math.ceil((MAX_MEDIA * 4) / 3) + 64 * 1024; // o base64 é um terço maior que o arquivo, mais o JSON em volta

export const whatsappGateway: ChannelAdapter = {
  kind: "whatsapp_gateway",
  capabilities: { maxText: 4096, buttons: false, audio: true },
  parse: (body) => parseEvolutionMessage(body)?.msg ?? null,
  async send(auth: ChannelAuth, chatId, msg) {
    const creds = parseGatewayCreds(auth.token);
    if (!creds) return { ok: false, error: "Canal do WhatsApp sem credencial válida" };
    // Imagem de saída ainda não: vai como link no fim do texto. Áudio: se a mensagem de voz sair, só ela sai; o texto é apenas o plano B se o áudio falhar.
    const text = [msg.text, msg.imageUrl].filter(Boolean).join("\n\n");
    let first: string | null = null;
    if (msg.audio) {
      const a = await sendVoice(creds, chatId, msg.audio);
      if (a.ok) return { ok: true, externalId: a.id }; // áudio entregue: não repete a resposta em texto
      if (!text) return { ok: false, error: a.error }; // sem texto para cair de volta: falha de verdade
      // com texto: o áudio falhou, mas o texto abaixo vai no lugar (a resposta conta como entregue se ele sair)
    }
    for (const part of text ? splitText(text, 4096) : []) {
      const r = await call(creds, "/message/sendText", { number: chatId, text: part });
      if (!r.ok) return { ok: false, error: r.error };
      const id = (r.data.key as { id?: unknown } | undefined)?.id;
      if (first === null && typeof id === "string" && id) first = `evolution:${id}`;
    }
    return { ok: true, externalId: first };
  },
  // O "digitando" fica para depois (a presença da Evolution é por instância, não por conversa).
  async typing() {},
  async download(auth, fileId, media) {
    const creds = parseGatewayCreds(auth.token);
    if (!creds) return null;
    const r = await call(creds, "/chat/getBase64FromMediaMessage", { message: mediaRef(media?.ref, fileId) ?? { key: { id: fileId } } }, MAX_MEDIA_RESPONSE);
    const b64 = r.ok && typeof r.data.base64 === "string" ? r.data.base64.replace(/^data:[^,]*,/, "") : "";
    if (!b64 || b64.length > (MAX_MEDIA * 4) / 3 + 8) return null;
    const mime = (r.ok && typeof r.data.mimetype === "string" ? r.data.mimetype : "audio/ogg").split(";")[0].trim();
    return { data: new Uint8Array(Buffer.from(b64, "base64")), mime };
  },
};
