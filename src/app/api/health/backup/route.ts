import { createAdminClient } from "@/lib/supabase/admin";
import { backupIsHealthy } from "@/lib/backup-health-rules";
import { clientIp, createHealthChecker } from "@/lib/health-db";

// Monitor externo (F06): "o backup diário do banco rodou nas últimas 36 h?". Pública e sem login, resposta mínima: 200 {ok,backup:"ok"} ou
// 503 {ok:false,backup:"error"}. Nada de horários, nomes de arquivo, contagens ou erros (a linha fica em worker_heartbeats, só service_role).
// Independe do GitHub Actions: se a cota acabar e o workflow for bloqueado, o batimento envelhece e o monitor externo avisa.
// Cache de 45 s, limite por IP e tempo limite: os mesmos do /api/health/db (src/lib/health-db.ts), em memória da instância (melhor esforço).
export const dynamic = "force-dynamic";

const checker = createHealthChecker({
  field: "backup",
  ping: async () => {
    const { data, error } = await createAdminClient().from("worker_heartbeats").select("last_ok_at").eq("worker", "backup").maybeSingle();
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
