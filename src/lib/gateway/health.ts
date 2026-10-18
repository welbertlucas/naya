import "server-only";
import { gatewayBaseUrlFromEnv } from "@/lib/gateway/base-url";
import { gatewayCredentialState, reconcileGatewayStatus, statusFromConfirmed, syncGatewayBaseUrl, type GatewayStatus } from "@/lib/gateway/connection";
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
// reasons: o "porquê" de cada falha, só CONTAGEM por categoria fixa (nunca id de canal, nome de instância, URL, token nem texto livre de erro). A soma é sempre igual a failed.
// Falha de comunicação (qualquer categoria daqui) NÃO é desconexão confirmada: nunca altera o estado salvo; só estado lido do gateway (conectado/desconectado) o altera.
export const GATEWAY_FAIL_REASONS = [
  "sem_resposta", "http_401", "http_403", "http_404", "http_5xx", "http_outro", "resposta_invalida",
  "credencial_ausente", "credencial_ilegivel", "instancia_divergente", "erro_gravacao", "erro_endereco", "erro_consulta",
] as const;
export type GatewayFailReason = (typeof GATEWAY_FAIL_REASONS)[number];
// urlUpdated: credenciais cujo endereço do gateway foi trocado pelo GATEWAY_BASE_URL atual (só o baseUrl; ver syncGatewayBaseUrl). Não conta como falha nem como correção de estado.
export type GatewayCheckResult = { checked: number; corrected: number; failed: number; concurrent: number; urlUpdated: number; reasons: Partial<Record<GatewayFailReason, number>> };

// Classifica o erro CURTO que o driver devolve (evolution.ts, função http: nunca traz URL, chave nem corpo). Optei por classificar o texto (função pura, testada contra os textos
// reais do driver) em vez de acrescentar um campo ao resultado do driver: o campo mudaria o formato de erro usado também no envio e em vários testes. Texto desconhecido = erro_consulta.
export function classifyDriverFailure(error: string): GatewayFailReason {
  if (error === "O gateway do WhatsApp não respondeu") return "sem_resposta";
  const http = /^Gateway do WhatsApp: HTTP (\d{3})$/.exec(error);
  if (http) {
    const code = Number(http[1]);
    return code === 401 ? "http_401" : code === 403 ? "http_403" : code === 404 ? "http_404" : code >= 500 ? "http_5xx" : "http_outro";
  }
  if (error === "Resposta inválida do gateway do WhatsApp" || error === "Resposta do gateway do WhatsApp grande demais") return "resposta_invalida";
  return "erro_consulta";
}

// Memória de log por instância (só deste processo): a deduplicação NÃO é global nem garantida por hora. Em ambiente serverless cada instância fria começa vazia,
// então o efeito real é "no máximo uma linha completa por instância e categoria a cada partida", e uma nova linha quando a categoria muda ou quando a instância volta a responder.
// Não há armazenamento persistente para isso de propósito. A linha-resumo por rodada com falhas sai sempre.
const lastLogged = new Map<string, GatewayFailReason>();

const timed: Fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(GATEWAY_CHECK_TIMEOUT_MS) });

export async function checkGatewayConnections(): Promise<GatewayCheckResult> {
  const out: GatewayCheckResult = { checked: 0, corrected: 0, failed: 0, concurrent: 0, urlUpdated: 0, reasons: {} };
  const db = createAdminClient();
  const driver = getGatewayDriver("evolution");
  const { data: rows, error } = await db.from("gateway_instances").select("client_id, channel_id, instance_name, status").eq("driver", driver.name).order("created_at").limit(GATEWAY_CHECK_LIMIT + 1);
  if (error) throw new Error(`erro ao listar instâncias do gateway: ${error.code ?? "desconhecido"}`);
  if (!rows?.length) return out;
  if (rows.length > GATEWAY_CHECK_LIMIT) console.warn(`gateway-saude: mais de ${GATEWAY_CHECK_LIMIT} instâncias; só as primeiras ${GATEWAY_CHECK_LIMIT} foram conferidas`);
  const batch = rows.slice(0, GATEWAY_CHECK_LIMIT);

  // Só canais ativos do tipo gateway; o client_id do canal tem de ser o mesmo da instância.
  const { data: channels, error: chErr } = await db.from("channels").select("id, client_id, settings").eq("kind", "whatsapp_gateway").eq("active", true).in("id", batch.map((r) => r.channel_id));
  if (chErr) throw new Error(`erro ao listar canais do gateway: ${chErr.code ?? "desconhecido"}`);
  const active = new Set((channels ?? []).map((c) => `${c.client_id}:${c.id}`));
  const todo = batch.filter((r) => active.has(`${r.client_id}:${r.channel_id}`));
  // Canal de ensaio (f44_ensaio) aponta de propósito para o gateway local: o endereço da credencial dele nunca é trocado.
  const ensaio = new Set((channels ?? []).filter((c) => !!c.settings && typeof c.settings === "object" && (c.settings as Record<string, unknown>).f44_ensaio === true).map((c) => c.id as string));
  const wanted = gatewayBaseUrlFromEnv(); // null = sem endereço configurado neste servidor: nenhuma credencial é tocada

  const fail = (channelId: string, reason: GatewayFailReason) => {
    out.failed++;
    out.reasons[reason] = (out.reasons[reason] ?? 0) + 1;
    if (lastLogged.get(channelId) !== reason) { lastLogged.set(channelId, reason); console.warn("gateway-saude: falha na conferência", channelId, reason); } // só o id do canal e a categoria
  };
  const ok = (channelId: string) => { if (lastLogged.delete(channelId)) console.info("gateway-saude: voltou a responder", channelId); };

  const one = async (r: (typeof todo)[number]) => {
    const ref = { clientId: r.client_id as string, channelId: r.channel_id as string };
    try {
      const cred = await gatewayCredentialState(db, ref);
      if (cred.status !== "ok") return fail(ref.channelId, cred.status === "ausente" ? "credencial_ausente" : "credencial_ilegivel");
      if (cred.creds.instance !== r.instance_name) return fail(ref.channelId, "instancia_divergente");
      let creds = cred.creds;
      if (wanted && !ensaio.has(ref.channelId) && creds.baseUrl !== wanted) { // só com divergência: endereço já certo não gera consulta nem gravação
        let swap: Awaited<ReturnType<typeof syncGatewayBaseUrl>>;
        try { swap = await syncGatewayBaseUrl(db, ref, r.instance_name as string, wanted); } catch { return fail(ref.channelId, "erro_endereco"); }
        if (swap === "mudou no meio") { out.concurrent++; return; } // outro processo regravou a credencial: nada sobrescrito, confere de novo na próxima rodada
        if (swap === "ausente") return fail(ref.channelId, "credencial_ausente");
        if (swap === "ilegivel") return fail(ref.channelId, "credencial_ilegivel");
        if (swap === "divergente") return fail(ref.channelId, "instancia_divergente");
        if (swap === "atualizada") { out.urlUpdated++; console.info("gateway-saude: endereço do gateway atualizado na credencial", ref.channelId); }
        creds = { ...creds, baseUrl: wanted };
      }
      const state = await driver.connectionState(creds, timed);
      if (!state.ok) return fail(ref.channelId, classifyDriverFailure(state.error)); // não é desconexão confirmada
      out.checked++;
      ok(ref.channelId);
      const next = statusFromConfirmed(state.data.state);
      if (!next) return; // conectando ou desconhecido: não altera
      let outcome: Awaited<ReturnType<typeof reconcileGatewayStatus>>;
      try { outcome = await reconcileGatewayStatus(db, ref, r.status as GatewayStatus, next); } catch { return fail(ref.channelId, "erro_gravacao"); }
      if (outcome === "corrigido") out.corrected++;
      else if (outcome === "mudou no meio") out.concurrent++;
    } catch (e) {
      if (lastLogged.get(ref.channelId) !== "erro_consulta") console.error("gateway-saude: exceção ao conferir", ref.channelId, e instanceof Error ? e.name : "erro"); // só o nome do tipo: a mensagem da exceção pode trazer endereço ou dado do gateway; sem repetir a cada rodada
      fail(ref.channelId, "erro_consulta");
    }
  };
  for (let i = 0; i < todo.length; i += CONCURRENCY) await Promise.all(todo.slice(i, i + CONCURRENCY).map(one));
  for (const id of [...lastLogged.keys()]) if (!todo.some((r) => r.channel_id === id)) lastLogged.delete(id); // instância que saiu da lista (apagada, inativa): esquece
  if (out.failed) console.warn(`gateway-saude: ${out.failed} falha(s) na rodada`, JSON.stringify(out.reasons));
  return out;
}
