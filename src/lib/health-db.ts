// F07-A: verificação de saúde do banco para o monitor externo (UptimeRobot e similares); o F07-B reaproveita o mesmo verificador no /api/health/worker. Regras:
// - resposta mínima: nada de erro interno, tabela, host, projeto, tempo de consulta ou dado de empresa;
// - cache em memória (CACHE_MS) para o monitor não virar uma consulta ao banco a cada chamada;
// - limite por IP em memória (RATE_MAX por RATE_WINDOW_MS) contra uso abusivo do endpoint público.
// IMPORTANTE: tudo isto vive na MEMÓRIA de cada instância serverless. Não é cache nem limite global: duas instâncias podem consultar o banco
// no mesmo minuto, e o limite por IP é "melhor esforço". Sem Redis, KV ou tabela no banco, de propósito (custo zero, sem infraestrutura nova).

export const CACHE_MS = 45_000; // dentro da janela de 30 a 60 s combinada
export const RATE_WINDOW_MS = 60_000;
// Um monitor externo chama a cada 5 min (de alguns pontos de verificação). 12 por minuto por IP deixa folga para testes manuais e para
// vários monitores atrás do mesmo IP, e ainda corta rajadas. A resposta repetida vem do cache, então o custo de cada chamada é baixo.
export const RATE_MAX = 12;
export const PING_TIMEOUT_MS = 5_000;
const MAX_TRACKED_IPS = 500; // teto de memória do limitador

export type HealthReply = { status: 200 | 429 | 503; body: { ok: boolean; db?: "ok" | "error"; worker?: "ok" | "error"; backup?: "ok" | "error"; gateway_backup?: "ok" | "error" }; retryAfter?: number };

export type HealthDeps = {
  /** Consulta mínima ao banco. true = respondeu certo. Pode lançar ou devolver false = falha. */
  ping: () => Promise<boolean>;
  now?: () => number;
  /** Só para o log do servidor; nunca vai na resposta. */
  log?: (message: string) => void;
  /** Nome do campo no JSON da resposta. Padrão "db" (/api/health/db); /api/health/worker usa "worker" e /api/health/backup usa "backup". */
  field?: "db" | "worker" | "backup" | "gateway_backup";
};

// IP do cliente. Na Vercel, x-forwarded-for, x-real-ip e x-vercel-forwarded-for trazem o IP público do cliente e a Vercel sobrescreve o
// x-forwarded-for (não repassa IP externo), então o cliente não consegue forjá-lo. O x-vercel-forwarded-for vem primeiro por não ser alterado
// por proxy na frente. Fora da Vercel (dev local) os cabeçalhos são do cliente: aí o limite é só "melhor esforço".
export function clientIp(headers: Headers): string {
  const pick = (v: string | null) => (v ?? "").split(",")[0].trim().slice(0, 64);
  return pick(headers.get("x-vercel-forwarded-for")) || pick(headers.get("x-real-ip")) || pick(headers.get("x-forwarded-for")) || "desconhecido";
}

export function createHealthChecker(deps: HealthDeps) {
  const now = deps.now ?? Date.now;
  const buckets = new Map<string, { count: number; resetAt: number }>();
  let cached: { at: number; ok: boolean } | null = null;
  let inFlight: Promise<boolean> | null = null;

  function limited(ip: string): number {
    const t = now();
    const b = buckets.get(ip);
    if (!b || t >= b.resetAt) {
      if (buckets.size >= MAX_TRACKED_IPS) {
        for (const [k, v] of buckets) if (t >= v.resetAt) buckets.delete(k);
        if (buckets.size >= MAX_TRACKED_IPS) buckets.delete(buckets.keys().next().value as string); // o mais antigo
      }
      buckets.set(ip, { count: 1, resetAt: t + RATE_WINDOW_MS });
      return 0;
    }
    b.count += 1;
    return b.count > RATE_MAX ? Math.max(1, Math.ceil((b.resetAt - t) / 1000)) : 0;
  }

  async function probe(): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("tempo esgotado")), PING_TIMEOUT_MS); });
      return (await Promise.race([deps.ping(), timeout])) === true;
    } catch (e) {
      deps.log?.(`health/${deps.field ?? "db"}: falha na consulta (${e instanceof Error ? e.message : "erro"})`.slice(0, 300));
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function check(ip: string): Promise<HealthReply> {
    const wait = limited(ip);
    if (wait > 0) return { status: 429, body: { ok: false }, retryAfter: wait };
    if (!cached || now() - cached.at >= CACHE_MS) {
      // Chamadas simultâneas dividem a mesma consulta.
      inFlight ??= probe().finally(() => { inFlight = null; });
      const ok = await inFlight;
      cached = { at: now(), ok };
    }
    const field = deps.field ?? "db";
    return cached.ok ? { status: 200, body: { ok: true, [field]: "ok" } } : { status: 503, body: { ok: false, [field]: "error" } };
  }

  return { check, reset: () => { buckets.clear(); cached = null; inFlight = null; } };
}
