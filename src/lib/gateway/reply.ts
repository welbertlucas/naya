import "server-only";
import { type Channel } from "@/lib/core";
import type { GatewayMessage } from "@/lib/gateway/driver";
import { type IngestResult, recordGatewayMessage } from "@/lib/gateway/ingest";
import { createAdminClient } from "@/lib/supabase/admin";

export { aiReplyEnabled } from "@/lib/gateway/ai-reply"; // regra pura em ai-reply.ts (sem server-only), usada também pela tela de Canais

// Eco da própria Naya: a Evolution devolve o que enviamos como messages.upsert com fromMe=true e o MESMO id externo. O núcleo só grava a linha
// da IA (out/ia) DEPOIS que o envio responde; se o eco ganhar essa corrida, ele entraria como mensagem da equipe e a linha da IA bateria no 23505.
// Não há marca estrutural do eco sem mexer no núcleo (o id só existe depois do envio), então: se o id já está gravado, nada a fazer; senão,
// uma espera única e curta antes de gravar. Janela estimada (NÃO medida): confirmar na ensaio2. É o único ponto de espera do T8.
export const ECHO_GRACE_MS = 2000;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function ingestTeamMessage(channel: Channel, parsed: GatewayMessage, sleep: (ms: number) => Promise<void> = pause): Promise<IngestResult | "eco"> {
  const known = async () => {
    const { data } = await createAdminClient().from("messages").select("id").eq("client_id", channel.client_id).eq("channel_id", channel.id).eq("external_id", parsed.msg.externalId).limit(1).maybeSingle();
    return !!data;
  };
  if (await known()) return "eco"; // eco depois da persistência (ou reentrega): já está no histórico
  await sleep(ECHO_GRACE_MS);
  const { result, conversationId } = await recordGatewayMessage(channel, parsed); // se a linha da IA entrou nesse intervalo, o 23505 vira "repetida"
  if (result === "gravada" && conversationId && parsed.fromPhone === true) await takeOverFromPhone(channel, conversationId); // eco da Naya e WhatsApp Web não contam
  return result;
}

// F55 (b): a equipe respondeu direto pelo celular (iPhone/Android, ver sentFromPhone). A conversa passa para atendimento humano, senão a IA responderia em cima da equipe na
// próxima mensagem do cliente. Atômico e só a partir de 'ia' (conversa já com a equipe ou encerrada fica como está); client_id do canal.
export const PHONE_TAKEOVER_SUMMARY = "A equipe respondeu pelo celular.";
export async function takeOverFromPhone(channel: Pick<Channel, "id" | "client_id">, conversationId: string): Promise<boolean> {
  const { data } = await createAdminClient().from("conversations").update({ status: "humano", handoff_at: new Date().toISOString(), summary: PHONE_TAKEOVER_SUMMARY })
    .eq("id", conversationId).eq("client_id", channel.client_id).eq("channel_id", channel.id).eq("status", "ia").select("id").maybeSingle();
  return !!data;
}
