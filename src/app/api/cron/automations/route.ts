import { timingSafeEqual } from "node:crypto";
import { processDueAutomations } from "@/lib/automations";
import { sendGatewayDownAlerts } from "@/lib/gateway/down-alert";
import { checkGatewayConnections } from "@/lib/gateway/health";
import { observeGatewayBackup } from "@/lib/gateway-backup-observer";
import { retryParkedInbound } from "@/lib/inbound-retry";
import { processEmailMarketing, startDueExecutions } from "@/lib/email-marketing";
import { processEvoConnectors } from "@/lib/evo/data";
import { heartbeatErrorText, heartbeatFinish, heartbeatStart } from "@/lib/worker-heartbeat";

// Gatilho do agendador de tarefas: o pg_cron/pg_net do Supabase chama esta rota a cada 5 minutos (migration
// 20261031000001). Quem processa de verdade é processDueAutomations — esta rota só confere o segredo e delega.
// F07-B: depois do segredo, grava o batimento (worker_heartbeats) no início e no fim; o /api/health/worker olha esse batimento.
// O comportamento operacional não muda: as etapas de e-mail continuam tolerantes a erro (a rota segue respondendo igual), só que agora o erro
// fica registrado no batimento e a rodada não conta como "sem erro". Gravar o batimento nunca quebra o worker.
export const maxDuration = 60;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  const got = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || !same(got, secret)) return new Response(null, { status: 401 });
  await heartbeatStart();
  let result;
  try {
    result = await processDueAutomations();
  } catch (e) {
    await heartbeatFinish(null, `processamento: ${heartbeatErrorText(e)}`);
    throw e; // igual a antes: a rota responde 500
  }
  // E-mail Marketing tem fila própria (não disputa o lote do lembrete/confirmação): abre as rodadas que venceram e envia.
  let emailError: string | null = null;
  const started = await startDueExecutions().catch((e) => { emailError ??= heartbeatErrorText(e); return 0; });
  const processed = await processEmailMarketing().catch((e) => { emailError ??= heartbeatErrorText(e); return null; });
  const email = { started, ...processed };
  // F10: mensagens recebidas que não chegaram a ser gravadas voltam à fila (inbound-retry.ts). Falha aqui nunca derruba o worker.
  const inbound = await retryParkedInbound().catch((e) => { emailError ??= `reprocesso de entradas: ${heartbeatErrorText(e)}`; return null; });
  // F47: confere o estado das conexões do gateway (gateway/health.ts). Gateway fora do ar NÃO é worker quebrado: a falha entra só em last_result e nunca derruba a rodada nem vira last_error.
  const gateway = await checkGatewayConnections().catch((e) => ({ checked: 0, corrected: 0, failed: 0, concurrent: 0, urlUpdated: 0, reasons: {}, error: heartbeatErrorText(e) }));
  // F47 (fatia 2): e-mail para quem marcou o aviso quando um WhatsApp por QR está caído há mais de 10 min (um por queda). Roda depois da conferência
  // acima, que corrige o estado salvo. Nunca derruba a rodada nem vira last_error.
  const gatewayDown = await sendGatewayDownAlerts().catch((e) => ({ due: 0, sent: 0, skipped: 0, failed: 0, error: heartbeatErrorText(e) }));
  // F47: confere se existe um backup VÁLIDO e recente do Postgres do gateway no release do GitHub (token só de leitura) e guarda a data dele; o
  // /api/health/gateway-backup alerta quando ela envelhece. Nunca lança e nunca vira last_error: backup atrasado não é worker quebrado.
  const gatewayBackup = await observeGatewayBackup().catch(() => ({ status: "erro_github" as const, reason: "excecao" }));
  // Conector EVO (docs/DESENHO_CONECTOR_EVO.md): a rodada diária de leitura do EVO de quem tem a rodada vencida (só consulta; nenhuma mensagem sai daqui). Nunca vira last_error.
  const evo = await processEvoConnectors().catch(() => ({ checked: 0, ran: 0, failed: 0, disabled: 0, error: "excecao" }));
  await heartbeatFinish({ ...result, email, inbound, gateway, gatewayDown, gatewayBackup: { status: gatewayBackup.status, reason: gatewayBackup.reason ?? null }, evo }, emailError ? `e-mail marketing: ${emailError}` : null);
  return Response.json({ ...result, email }); // a resposta da rota segue igual; o reprocesso de entradas aparece só no batimento (last_result)
}
