import { timingSafeEqual } from "node:crypto";
import { processDueAutomations } from "@/lib/automations";
import { processEmailMarketing, startDueExecutions } from "@/lib/email-marketing";

// Gatilho do agendador de tarefas: o pg_cron/pg_net do Supabase chama esta rota a cada 5 minutos (migration
// 20261031000001). Quem processa de verdade é processDueAutomations — esta rota só confere o segredo e delega.
export const maxDuration = 60;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  const got = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || !same(got, secret)) return new Response(null, { status: 401 });
  const result = await processDueAutomations();
  // E-mail Marketing tem fila própria (não disputa o lote do lembrete/confirmação): abre as rodadas que venceram e envia.
  const email = { started: await startDueExecutions().catch(() => 0), ...(await processEmailMarketing().catch(() => null)) };
  return Response.json({ ...result, email });
}
