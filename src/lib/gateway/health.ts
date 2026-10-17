import "server-only";
import { gatewayCredentialState, reconcileGatewayStatus, statusFromConfirmed, type GatewayStatus } from "@/lib/gateway/connection";
import type { Fetch } from "@/lib/gateway/driver";
import { getGatewayDriver } from "@/lib/gateway/registry";
import { createAdminClient } from "@/lib/supabase/admin";

// F47: conferência periódica do estado das conexões do gateway (WhatsApp por QR). Roda no worker de automações (a cada 5 min), sem rotina nova.
// Existe porque o connection.update do gateway pode se perder: sem isto, a Naya continuaria achando que o número está conectado (ou desconectado).
// Regras:
//  - SÓ consulta (connectionState). Nunca connect/logout/envio: não gera QR, não mexe na sessão e não manda mensagem.
//  - Falha ao consultar (gateway fora do ar, tempo esgotado, credencial ausente ou ilegível) NÃO é desconexão confirmada: só conta e registra, e o estado salvo fica como está.
//  - Estado "conectando" ou desconhecido: não altera nada. Só o estado CONFIRMADO (conectado/desconectado) é gravado, pela troca condicional de reconcileGatewayStatus.
//  - Uma instância com problema nunca impede a conferência das outras; tudo filtrado por client_id + channel_id (o que o gateway diz não decide empresa nem canal).
export const GATEWAY_CHECK_LIMIT = 50; // instâncias por rodada (piloto); acima disso, avisa no log
export const GATEWAY_CHECK_TIMEOUT_MS = 4000; // por consulta
const CONCURRENCY = 5;

// checked: consultas que deram resposta; corrected: estados (instância e/ou espelho) corrigidos; failed: falhas de consulta, de credencial ou de gravação;
// concurrent: respostas descartadas porque um webhook (ou outra rodada) gravou depois da leitura (conferidas de novo na próxima rodada).
export type GatewayCheckResult = { checked: number; corrected: number; failed: number; concurrent: number };

const timed: Fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(GATEWAY_CHECK_TIMEOUT_MS) });

export async function checkGatewayConnections(): Promise<GatewayCheckResult> {
  const out: GatewayCheckResult = { checked: 0, corrected: 0, failed: 0, concurrent: 0 };
  const db = createAdminClient();
  const driver = getGatewayDriver("evolution");
  const { data: rows, error } = await db.from("gateway_instances").select("client_id, channel_id, instance_name, status").eq("driver", driver.name).order("created_at").limit(GATEWAY_CHECK_LIMIT + 1);
  if (error) throw new Error(`erro ao listar instâncias do gateway: ${error.code ?? "desconhecido"}`);
  if (!rows?.length) return out;
  if (rows.length > GATEWAY_CHECK_LIMIT) console.warn(`gateway-saude: mais de ${GATEWAY_CHECK_LIMIT} instâncias; só as primeiras ${GATEWAY_CHECK_LIMIT} foram conferidas`);
  const batch = rows.slice(0, GATEWAY_CHECK_LIMIT);

  // Só canais ativos do tipo gateway; o client_id do canal tem de ser o mesmo da instância.
  const { data: channels, error: chErr } = await db.from("channels").select("id, client_id").eq("kind", "whatsapp_gateway").eq("active", true).in("id", batch.map((r) => r.channel_id));
  if (chErr) throw new Error(`erro ao listar canais do gateway: ${chErr.code ?? "desconhecido"}`);
  const active = new Set((channels ?? []).map((c) => `${c.client_id}:${c.id}`));
  const todo = batch.filter((r) => active.has(`${r.client_id}:${r.channel_id}`));

  const one = async (r: (typeof todo)[number]) => {
    const ref = { clientId: r.client_id as string, channelId: r.channel_id as string };
    try {
      const cred = await gatewayCredentialState(db, ref);
      if (cred.status !== "ok" || cred.creds.instance !== r.instance_name) { console.warn("gateway-saude: sem credencial válida", ref.channelId); out.failed++; return; }
      const state = await driver.connectionState(cred.creds, timed);
      if (!state.ok) { console.warn("gateway-saude: falha ao consultar", ref.channelId, state.error); out.failed++; return; } // não é desconexão confirmada
      out.checked++;
      const next = statusFromConfirmed(state.data.state);
      if (!next) return; // conectando ou desconhecido: não altera
      const outcome = await reconcileGatewayStatus(db, ref, r.status as GatewayStatus, next);
      if (outcome === "corrigido") out.corrected++;
      else if (outcome === "mudou no meio") out.concurrent++;
    } catch (e) {
      console.error("gateway-saude: falha ao conferir", ref.channelId, e instanceof Error ? e.message.slice(0, 200) : "erro"); // só o id do canal
      out.failed++;
    }
  };
  for (let i = 0; i < todo.length; i += CONCURRENCY) await Promise.all(todo.slice(i, i + CONCURRENCY).map(one));
  return out;
}
