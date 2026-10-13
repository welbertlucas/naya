import "server-only";
import type { Inbound } from "@/lib/channels/adapter";
import { createAdminClient } from "@/lib/supabase/admin";

// F10: mensagem recebida que não chegou a ser gravada fica numa fila (tabela inbound_failures) e é reprocessada pelo worker de automações (inbound-retry.ts).
// Guardar NUNCA pode quebrar nem trocar o resultado de quem chama: toda falha daqui só vai para o log do servidor (sem texto, telefone nem segredo).
export const INBOUND_RETRY_WAITS_MIN = [1, 5, 15, 30, 60] as const; // espera até a próxima tentativa, depois da 1ª, 2ª... falha
export const INBOUND_RETRY_MAX = INBOUND_RETRY_WAITS_MIN.length; // tentativas do worker; depois disso a pendência é abandonada (fica registrada)
export const INBOUND_MAX_AGE_HOURS = 6; // uma resposta da IA muito tempo depois da pergunta não ajuda mais ninguém

export const nextRetryAt = (attempts: number, now: Date) => new Date(now.getTime() + INBOUND_RETRY_WAITS_MIN[Math.min(Math.max(attempts, 1), INBOUND_RETRY_MAX) - 1] * 60000);
export const tooOld = (createdAt: string, now: Date) => now.getTime() - Date.parse(createdAt) > INBOUND_MAX_AGE_HOURS * 3600000;
export const isInbound = (v: unknown): v is Inbound => {
  const m = v as Inbound | null;
  return !!m && typeof m.externalId === "string" && typeof m.chatId === "string" && typeof m.text === "string" && typeof m.from?.id === "string" && ["texto", "audio", "imagem", "arquivo"].includes(m.kind);
};

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

// Guarda a mensagem para reprocessar (idempotente: o mesmo canal + id externo só entra uma vez, mesmo se esta falha se repetir).
export async function parkInbound(channel: { id: string; client_id: string }, msg: Inbound, error: unknown): Promise<void> {
  try {
    const { error: e } = await createAdminClient().from("inbound_failures").upsert(
      { client_id: channel.client_id, channel_id: channel.id, external_id: msg.externalId, payload: msg, error: reason(error), next_try_at: nextRetryAt(1, new Date()).toISOString() },
      { onConflict: "channel_id,external_id", ignoreDuplicates: true },
    );
    if (e) console.error("inbound: não foi possível guardar a mensagem não gravada", channel.id, e.code ?? "erro");
  } catch (e) {
    console.error("inbound: não foi possível guardar a mensagem não gravada", channel.id, reason(e).slice(0, 80));
  }
}
