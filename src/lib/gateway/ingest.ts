import "server-only";
import type { Inbound } from "@/lib/channels/adapter";
import { whatsappGateway } from "@/lib/channels/whatsapp-gateway";
import { type Channel, channelAuth, findContact, storeInboundAudio } from "@/lib/core";
import { inboundBody } from "@/lib/core-rules";
import type { EvolutionMessage } from "@/lib/channels/evolution-gateway";
import { recognize, speechConfigured } from "@/lib/speech";
import { createAdminClient } from "@/lib/supabase/admin";

// F44: grava no histórico a mensagem que chegou pelo gateway, SEM responder, SEM IA e SEM download de mídia.
// Reaproveita a resolução de contato do núcleo (findContact) e a regra de repetida do banco (unique channel_id + external_id).
// Cliente que escreveu = direction "in", author "contato". Equipe pelo celular (fromMe) = direction "out", author "equipe", payload.origin "celular".
// fromMe de um contato que ainda NÃO existe no CRM: não cria contato nem conversa (ignorada); só entra no histórico de quem já é contato.
// O client_id vem do canal (já resolvido a partir da gateway_instance), nunca do payload.
export type IngestResult = "gravada" | "repetida" | "sem conversa" | "ignorada";

const WEEK = 7 * 24 * 3600_000;
// O horário do WhatsApp só vale se for plausível (até 7 dias atrás e até 5 min no futuro); senão, vale o de agora.
const when = (sentAt: string | null, now = Date.now()) => {
  const t = sentAt ? Date.parse(sentAt) : NaN;
  return Number.isFinite(t) && t > now - WEEK && t < now + 300_000 ? new Date(t).toISOString() : new Date(now).toISOString();
};

export async function recordGatewayMessage(channel: Channel, parsed: EvolutionMessage): Promise<{ result: IngestResult; conversationId: string | null }> {
  const db = createAdminClient();
  const { msg, fromMe } = parsed;
  let contact: { id: string } | null;
  if (fromMe) {
    const { data } = await db.from("contact_identities").select("contact_id").eq("client_id", channel.client_id).eq("channel_kind", channel.kind).eq("external_id", msg.from.id).maybeSingle();
    contact = data ? { id: data.contact_id as string } : null;
    if (!contact) return { result: "ignorada", conversationId: null };
  } else contact = await findContact(db, channel.client_id, channel.kind, msg);

  let { data: conv } = await db.from("conversations").select("id").eq("client_id", channel.client_id).eq("contact_id", contact.id).eq("channel_id", channel.id)
    .neq("status", "encerrada").order("last_message_at", { ascending: false }).limit(1).maybeSingle();
  conv ??= (await db.from("conversations").insert({ client_id: channel.client_id, contact_id: contact.id, channel_id: channel.id, status: "ia" }).select("id").single()).data;
  if (!conv) return { result: "sem conversa", conversationId: null };

  const at = when(parsed.sentAt);
  const { error } = await db.from("messages").insert({
    client_id: channel.client_id, conversation_id: conv.id, channel_id: channel.id, kind: msg.kind, body: inboundBody(msg.text, msg.kind, msg.media?.seconds),
    external_id: msg.externalId, created_at: at,
    ...(fromMe ? { direction: "out", author: "equipe", delivery_status: "enviada", payload: { origin: "celular" } } : { direction: "in", author: "contato" }),
  });
  if (error) {
    if (error.code === "23505") return { result: "repetida", conversationId: conv.id };
    throw new Error(`erro ao gravar mensagem: ${error.code ?? "desconhecido"}`); // sem texto da mensagem nem do banco
  }
  await db.from("conversations").update({ last_message_at: at }).eq("id", conv.id).eq("client_id", channel.client_id);
  if (!fromMe) await db.from("contacts").update({ last_message_at: at }).eq("id", contact.id).eq("client_id", channel.client_id);
  return { result: "gravada", conversationId: conv.id };
}

// Áudio recebido: baixa do gateway (só em memória), guarda o arquivo na pasta PRIVADA da empresa (o mesmo mecanismo do núcleo, storeInboundAudio:
// bucket "conversas", para a equipe ouvir no painel) e transcreve com o Azure Speech (STT, não é IA generativa), guardando o texto em
// messages.transcript da MESMA mensagem (canal + id externo da Evolution). Roda DEPOIS de responder ao webhook.
// Só OGG/Opus e WAV vão ao Azure (recognize recusa o resto). Sem Azure, formato não suportado ou falha de download, armazenamento ou transcrição:
// a mensagem continua gravada (sem transcrição, ou sem arquivo) e nada é inventado. Sem IA generativa e sem conversão de formato.
export type TranscribeResult = "transcrita" | "sem azure" | "sem audio" | "sem transcricao";
export async function transcribeGatewayAudio(channel: Channel, msg: Inbound, conversationId: string | null = null): Promise<TranscribeResult> {
  if (msg.kind !== "audio" || !msg.media) return "sem audio";
  const auth = await channelAuth(channel);
  const audio = auth ? await whatsappGateway.download?.(auth, msg.media.fileId, msg.media).catch(() => null) : null;
  if (!audio) return "sem audio";
  const db = createAdminClient();
  const own = (q: ReturnType<ReturnType<typeof db.from>["update"]>) => q.eq("client_id", channel.client_id).eq("channel_id", channel.id).eq("external_id", msg.externalId);
  const path = conversationId ? await storeInboundAudio(db, channel.client_id, conversationId, audio).catch(() => null) : null;
  if (path) await own(db.from("messages").update({ media_path: path }));
  if (!speechConfigured()) return "sem azure";
  const heard = await recognize({ clientId: channel.client_id, audio: audio.data, mime: audio.mime, lang: null, conversationId });
  if (!heard) return "sem transcricao";
  await own(db.from("messages").update({ transcript: heard }));
  return "transcrita";
}

// Tudo o que roda depois da resposta ao webhook: grava a mensagem e, se for áudio de cliente recém-gravado, guarda o arquivo e transcreve.
export async function ingestGatewayEvent(channel: Channel, parsed: EvolutionMessage): Promise<IngestResult> {
  const { result, conversationId } = await recordGatewayMessage(channel, parsed);
  if (result === "gravada" && !parsed.fromMe && parsed.msg.kind === "audio") await transcribeGatewayAudio(channel, parsed.msg, conversationId).catch(() => undefined); // falha do áudio nunca desfaz a mensagem gravada
  return result;
}
