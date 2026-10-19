import { createAdminClient } from "@/lib/supabase/admin";
import { backupIsHealthy } from "@/lib/backup-health-rules";
import { clientIp, createHealthChecker } from "@/lib/health-db";

// Monitor externo (F47): "existe um backup VÁLIDO do Postgres do gateway com menos de 36 h?". Pública e sem login, resposta mínima:
// 200 {ok,gateway_backup:"ok"} ou 503 {ok:false,gateway_backup:"error"}. Nada de horários, nomes de arquivo, contagens ou erros.
// Quem grava o dado é o observador do worker (gateway-backup-observer.ts), a partir do que está PUBLICADO no release do GitHub: este endpoint só
// lê a data do último backup válido (worker_heartbeats, linha 'gateway_backup') e usa a mesma regra de 36 h do backup da F06. Não chama o GitHub,
// então não depende dele no momento da consulta. Cache de 45 s e limite por IP: os mesmos do /api/health/db (src/lib/health-db.ts).
export const dynamic = "force-dynamic";

const checker = createHealthChecker({
  field: "gateway_backup",
  ping: async () => {
    const { data, error } = await createAdminClient().from("worker_heartbeats").select("last_ok_at").eq("worker", "gateway_backup").maybeSingle();
    if (error) throw new Error(error.message);
    return backupIsHealthy(data, Date.now());
  },
  log: (message) => console.error(message),
});

const HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const r = await checker.check(clientIp(request.headers));
  return Response.json(r.body, { status: r.status, headers: r.retryAfter ? { ...HEADERS, "Retry-After": String(r.retryAfter) } : HEADERS });
}
