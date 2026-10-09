// F18: Preview e Development nunca falam com um banco remoto por engano (em especial o de produção).
// Regra: fora da produção (VERCEL_ENV diferente de "production", inclusive ausente, como no `next dev` e no `next start`
// locais) o Supabase tem de ser LOCAL (127.0.0.1, localhost, host.docker.internal) ou estar na lista de liberação explícita
// NAYA_NONPROD_SUPABASE_HOSTS (hosts exatos, separados por vírgula; ex.: um projeto Supabase só de teste).
// A produção não é afetada. Funções puras: o que lê o ambiente é só `assertSafeBackend`.

export type Env = Record<string, string | undefined>;
export type GuardResult = { ok: true } | { ok: false; reason: string };

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "host.docker.internal"]);

export function isProduction(env: Env = process.env) {
  return env.VERCEL_ENV === "production";
}

function hostOf(url: string | undefined) {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function checkBackend(env: Env = process.env): GuardResult {
  if (isProduction(env)) return { ok: true };
  // Testes (Vitest) e a etapa de build não abrem conexão real: a trava vale em tempo de execução.
  if (env.NODE_ENV === "test" || env.NEXT_PHASE === "phase-production-build") return { ok: true };

  const host = hostOf(env.NEXT_PUBLIC_SUPABASE_URL);
  if (!host) return { ok: false, reason: "NEXT_PUBLIC_SUPABASE_URL ausente ou inválida fora da produção." };
  if (LOCAL_HOSTS.has(host)) return { ok: true };

  const allowed = (env.NAYA_NONPROD_SUPABASE_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.includes(host)) return { ok: true };

  return {
    ok: false,
    reason: `Fora da produção só é permitido Supabase local ou um host liberado em NAYA_NONPROD_SUPABASE_HOSTS (host recusado: ${host}).`,
  };
}

// Lança antes de qualquer conexão. A mensagem nunca traz chaves nem o valor completo das variáveis.
export function assertSafeBackend(env: Env = process.env) {
  const r = checkBackend(env);
  if (!r.ok) throw new Error(`Ambiente bloqueado (F18): ${r.reason}`);
}
