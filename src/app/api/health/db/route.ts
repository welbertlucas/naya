import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, createHealthChecker } from "@/lib/health-db";

// Monitor externo (F07-A): "o app responde e o banco responde?". Pública e sem login (o proxy a libera sem tocar na sessão).
// Resposta mínima, sem detalhes. Cache e limite por IP em memória da instância: ver src/lib/health-db.ts.
export const dynamic = "force-dynamic";

// try_uuid é uma função SQL pura e imutável que já existe (não lê nenhuma tabela): passa pelo PostgREST e pelo Postgres com a mesma chave
// de servidor que os workers usam, sem consultar dado de empresa. Só vale se devolver o valor esperado.
const SAMPLE = "00000000-0000-4000-8000-000000000000";

const checker = createHealthChecker({
  ping: async () => {
    const { data, error } = await createAdminClient().rpc("try_uuid", { v: SAMPLE });
    if (error) throw new Error(error.message);
    return data === SAMPLE;
  },
  log: (message) => console.error(message),
});

// no-store: nada de cache de CDN/navegador. Quem controla os 45 s é o cache da aplicação, para o monitor nunca receber um "200" velho.
const HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const r = await checker.check(clientIp(request.headers));
  return Response.json(r.body, { status: r.status, headers: r.retryAfter ? { ...HEADERS, "Retry-After": String(r.retryAfter) } : HEADERS });
}
