import "server-only";
import { ADAPTERS } from "@/lib/channels/registry";
import { channelAuth, handleInbound } from "@/lib/core";
import { INBOUND_RETRY_MAX, isInbound, nextRetryAt, tooOld } from "@/lib/inbound-failures";
import { createAdminClient } from "@/lib/supabase/admin";

// F10: reprocessa as mensagens recebidas que não chegaram a ser gravadas (inbound-failures.ts). Roda no worker de automações (a cada 5 min), em lote pequeno.
// Seguro por construção: handleInbound grava com id externo único (mensagem já gravada = "repetida", sem resposta duplicada) e cada tentativa é reservada ANTES de rodar
// (compare-and-swap em attempts), então duas rodadas simultâneas não processam a mesma mensagem.
export type InboundRetryResult = { retried: number; resolved: number; failed: number; gaveUp: number };
const BATCH = 10;

export async function retryParkedInbound(now = new Date()): Promise<InboundRetryResult> {
  const out: InboundRetryResult = { retried: 0, resolved: 0, failed: 0, gaveUp: 0 };
  const db = createAdminClient();
  const { data: rows, error } = await db.from("inbound_failures").select("id, client_id, channel_id, payload, attempts, created_at")
    .eq("status", "pendente").lte("next_try_at", now.toISOString()).order("created_at").limit(BATCH);
  if (error || !rows?.length) return out; // tabela ainda não existe ou nada a fazer
  for (const row of rows) {
    const give = async (why: string) => { await db.from("inbound_failures").update({ status: "desistiu", error: why }).eq("id", row.id); out.gaveUp++; };
    if (!isInbound(row.payload)) { await give("payload inválido"); continue; }
    if (tooOld(row.created_at as string, now)) { await give("passou do prazo de reprocesso"); continue; }
    const attempts = (row.attempts as number) + 1;
    if (attempts > INBOUND_RETRY_MAX) { await give("limite de tentativas"); continue; }
    // Reserva a tentativa: só segue quem conseguiu mudar attempts (outra rodada, se houver, não acha a linha).
    const { data: claimed } = await db.from("inbound_failures").update({ attempts, next_try_at: nextRetryAt(attempts, now).toISOString() })
      .eq("id", row.id).eq("attempts", row.attempts).eq("status", "pendente").select("id");
    if (!claimed?.length) continue;
    out.retried++;
    try {
      const { data: channel } = await db.from("channels").select("id, client_id, kind, external_id, active, settings").eq("id", row.channel_id).eq("client_id", row.client_id).maybeSingle();
      const adapter = channel ? ADAPTERS[channel.kind] : undefined;
      const auth = channel && channel.active ? await channelAuth(channel) : null;
      if (!channel || !adapter || !auth) throw new Error("canal indisponível");
      const result = await handleInbound(channel, adapter, auth, row.payload);
      if (result.startsWith("erro ao gravar")) throw new Error(result.slice(0, 200));
      // Sem o texto do cliente guardado depois de resolvida (LGPD): payload vazio.
      await db.from("inbound_failures").update({ status: "resolvida", resolved_at: new Date().toISOString(), payload: {}, error: null }).eq("id", row.id);
      out.resolved++;
    } catch (e) {
      out.failed++;
      await db.from("inbound_failures").update({ error: (e instanceof Error ? e.message : String(e)).slice(0, 300) }).eq("id", row.id);
    }
  }
  return out;
}
