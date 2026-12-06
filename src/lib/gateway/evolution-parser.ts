// Conversão do webhook da Evolution API (messages.upsert) para o formato único da Naya. Puro: sem rede, sem banco.
// Formato conferido só na documentação do repositório da Evolution; os campos exatos (remoteJidAlt, source etc.) devem ser
// confirmados na captura do ensaio. Nada do formato da Evolution sai deste arquivo.
import type { Inbound } from "@/lib/channels/adapter";
import type { GatewayMessage } from "@/lib/gateway/driver";
import { normalizeBrPhone } from "@/lib/phone";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

// Mensagens embrulhadas (temporárias, "ver uma vez", documento com legenda, editadas): desembrulha até 3 níveis.
const WRAPPERS = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "documentWithCaptionMessage", "editedMessage"];
function unwrap(message: Obj | null): Obj | null {
  let m = message;
  for (let i = 0; i < 3 && m; i++) {
    const w = WRAPPERS.find((k) => obj(obj(m![k])?.message));
    if (!w) break;
    m = obj(obj(m[w])?.message);
  }
  return m;
}

// Sem conteúdo útil para atender: reação, protocolo (apagar/editar), chave de grupo, voto de enquete.
const IGNORED = ["reactionMessage", "protocolMessage", "senderKeyDistributionMessage", "pollUpdateMessage", "keepInChatMessage"];
const METADATA = ["messageContextInfo", "senderKeyDistributionMessage"];

const digitsOf = (jid: string) => jid.split("@")[0].split(":")[0].replace(/\D/g, "");

export type EvolutionMessage = GatewayMessage;

// includeFromMe (padrão: não): devolve também o que a própria conta enviou, marcado com fromMe=true. A rota de ensaio antiga NÃO usa:
// lá o eco é descartado, porque tudo o que entra aciona a IA.
export function parseEvolutionMessage(body: unknown, opts: { includeFromMe?: boolean } = {}): EvolutionMessage | null {
  const b = obj(body);
  if (!b) return null;
  if (String(b.event ?? "").toLowerCase().replace(/_/g, ".") !== "messages.upsert") return null;
  const instance = str(b.instance);
  const data = Array.isArray(b.data) ? obj(b.data[0]) : obj(b.data);
  const key = obj(data?.key);
  const id = str(key?.id);
  const remoteJid = str(key?.remoteJid);
  if (!instance || !data || !key || !id || !remoteJid) return null;
  const fromMe = key.fromMe === true; // o que a própria conta enviou (a Naya ou o celular da empresa)
  if (fromMe && !opts.includeFromMe) return null;

  // Só conversa direta com pessoas: grupos, status, listas de transmissão e canais não são atendimento.
  if (/@(g\.us|broadcast|newsletter)$/.test(remoteJid) || remoteJid === "status@broadcast") return null;

  // Telefone real: do próprio jid, ou do campo alternativo quando o jid vem como @lid (conta com número oculto).
  const alt = str(key.remoteJidAlt);
  const phoneJid = remoteJid.endsWith("@s.whatsapp.net") ? remoteJid : alt?.endsWith("@s.whatsapp.net") ? alt : null;
  const rawDigits = phoneJid ? digitsOf(phoneJid) : "";
  const phone = rawDigits ? normalizeBrPhone(rawDigits) : null;
  const fromId = phoneJid ? phone ?? rawDigits : remoteJid; // sem telefone: a identidade é o próprio @lid
  if (!fromId) return null;
  const chatId = phoneJid ? rawDigits : remoteJid;

  const m = unwrap(obj(data.message));
  if (!m) return null;
  const present = Object.keys(m).filter((k) => !METADATA.includes(k));
  if (!present.length || present.every((k) => IGNORED.includes(k))) return null;

  const caption = (k: string) => str(obj(m[k])?.caption) ?? "";
  let kind: Inbound["kind"] = "arquivo", text = "";
  let media: Inbound["media"];
  if (typeof m.conversation === "string") { kind = "texto"; text = m.conversation; }
  else if (obj(m.extendedTextMessage)) { kind = "texto"; text = str(obj(m.extendedTextMessage)!.text) ?? ""; }
  else if (obj(m.buttonsResponseMessage)) { kind = "texto"; text = str(obj(m.buttonsResponseMessage)!.selectedDisplayText) ?? ""; }
  else if (obj(m.listResponseMessage)) { kind = "texto"; text = str(obj(m.listResponseMessage)!.title) ?? ""; }
  else if (obj(m.templateButtonReplyMessage)) { kind = "texto"; text = str(obj(m.templateButtonReplyMessage)!.selectedDisplayText) ?? ""; }
  else if (obj(m.audioMessage)) {
    const a = obj(m.audioMessage)!;
    kind = "audio";
    // ref: a chave e o audioMessage do webhook (url, directPath, mediaKey...). A Evolution só baixa pelo id se tiver a mensagem no
    // banco dela (DATABASE_SAVE_DATA_NEW_MESSAGE=false, de propósito); com a mensagem em mãos ela baixa direto. Fica só na memória.
    media = { fileId: id, mime: (str(a.mimetype) ?? "audio/ogg").split(";")[0].trim(), ...(typeof a.seconds === "number" ? { seconds: a.seconds } : {}), ref: { key, message: { audioMessage: a } } };
  }
  else if (obj(m.imageMessage)) { kind = "imagem"; text = caption("imageMessage"); }
  else if (obj(m.stickerMessage)) { kind = "imagem"; }
  else { text = caption("videoMessage") || caption("documentMessage"); } // vídeo, documento, localização, contato...
  if (kind === "texto" && !text.trim()) return null;

  // Em fromMe o pushName é o da PRÓPRIA conta (a empresa), nunca o do cliente: não vira nome de contato.
  const name = fromMe ? null : str(data.pushName)?.trim() || null;
  const ts = Number(data.messageTimestamp);
  const sentAt = Number.isFinite(ts) && ts > 0 ? new Date((ts > 1e12 ? ts : ts * 1000)).toISOString() : null;
  return { instance, fromMe, ...(fromMe ? { fromPhone: sentFromPhone(id) } : {}), sentAt, msg: { externalId: `evolution:${id}`, from: { id: fromId, name, phone }, chatId, kind, text: text.slice(0, 4000), ...(media ? { media } : {}) } };
}

// F55 (b): a mensagem da própria conta saiu de um aparelho da equipe (celular, app de computador) ou do gateway? Decide pelo formato do id.
// Tudo o que a Naya envia pelo gateway sai com id "3EB0…" de 22 caracteres (generateMessageID do Baileys 7; conferido no pacote e nas mensagens
// da Naya em produção em 06/12/2026). A regra de aparelho do Baileys (getDevice) não cobre o formato atual do celular: uma resposta real de
// celular chegou com id "2A" + 18 caracteres, que ela chama de "desconhecido". Por isso a regra é a inversa: só o formato da Naya ("3E" + 20,
// que é também o do WhatsApp Web) fica de fora; qualquer outro id conta como resposta da equipe. Limite: resposta pelo WhatsApp Web não conta.
export function sentFromPhone(id: string): boolean {
  return id.length > 0 && !/^3E.{20}$/.test(id);
}
