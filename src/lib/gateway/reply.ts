import "server-only";
import { type Channel } from "@/lib/core";
import type { GatewayMessage } from "@/lib/gateway/driver";
import { type IngestResult, recordGatewayMessage } from "@/lib/gateway/ingest";
import { createAdminClient } from "@/lib/supabase/admin";

// F44 T8: a IA responde pelo gateway só nos canais com channels.settings.ai_reply === true (desligado por padrão; sem migração).
// Flag desligada: a rota só grava, como antes.
export const aiReplyEnabled = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && !Array.isArray(settings) && (settings as Record<string, unknown>).ai_reply === true;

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
  return (await recordGatewayMessage(channel, parsed)).result; // se a linha da IA entrou nesse intervalo, o 23505 vira "repetida"
}
