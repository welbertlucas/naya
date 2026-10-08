import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, createHealthChecker } from "@/lib/health-db";
import { WORKER_STALE_MS, workerIsHealthy } from "@/lib/worker-health-rules";

// Monitor externo (F07-B): "o automations-worker está batendo e a fila anda?". Pública e sem login, resposta mínima: 200 {ok,worker:"ok"} ou
// 503 {ok:false,worker:"error"}. Nada de último erro, horários, contagens ou nomes internos (isso fica na tabela worker_heartbeats, só service_role).
// Cache de 45 s, limite por IP e tempo limite: os mesmos do /api/health/db (src/lib/health-db.ts), em memória da instância (melhor esforço).
export const dynamic = "force-dynamic";

const checker = createHealthChecker({
  field: "worker",
  ping: async () => {
    const db = createAdminClient();
    const now = Date.now();
    const cutoff = new Date(now - WORKER_STALE_MS).toISOString();
    const [hb, overdue] = await Promise.all([
      db.from("worker_heartbeats").select("last_started_at, last_ok_at").eq("worker", "automations").maybeSingle(),
      // Só a fila principal (a que o claim_automation_runs reivindica): o e-mail marketing tem fila própria e fica parado de propósito
      // enquanto o serviço de e-mail está desligado. Fila vazia não é erro.
      db.from("automation_runs").select("id").eq("status", "agendado").lt("due_at", cutoff).or("channel.is.null,channel.neq.email").limit(1),
    ]);
    if (hb.error) throw new Error(hb.error.message);
    if (overdue.error) throw new Error(overdue.error.message);
    return workerIsHealthy(hb.data, (overdue.data?.length ?? 0) > 0, now);
  },
  log: (message) => console.error(message),
});

const HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const r = await checker.check(clientIp(request.headers));
  return Response.json(r.body, { status: r.status, headers: r.retryAfter ? { ...HEADERS, "Retry-After": String(r.retryAfter) } : HEADERS });
}
