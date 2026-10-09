import { timingSafeEqual } from "node:crypto";
import { processDueAutomations } from "@/lib/automations";
import { processEmailMarketing, startDueExecutions } from "@/lib/email-marketing";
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
  await heartbeatFinish({ ...result, email }, emailError ? `e-mail marketing: ${emailError}` : null);
  return Response.json({ ...result, email });
}
