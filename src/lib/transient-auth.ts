// 401 intermitente do Supabase ("JWT issued at future") visto na produção no primeiro pedido de algumas rodadas do cron (16/10/2026).
// Causa raiz NÃO comprovada: este helper só reduz o impacto, tentando UMA vez de novo. Qualquer outro erro (chave inválida, 403, 500…) não se repete.
const FUTURE_JWT = /issued at future/i;
export const TRANSIENT_AUTH_RETRY_MS = 500;

export const isFutureJwtError = (e: unknown) => !!e && typeof e === "object" && FUTURE_JWT.test(String((e as { message?: unknown }).message ?? ""));

type Result = { error: unknown };

/** Roda `run`; se o erro for o 401 transitório de JWT no futuro, espera um pouco e roda mais uma vez (só uma). Só para chamadas seguras de repetir. */
export async function retryOnceOnFutureJwt<T extends Result>(run: () => PromiseLike<T>, onRetry?: () => void, delayMs = TRANSIENT_AUTH_RETRY_MS): Promise<T> {
  const first = await run();
  if (!isFutureJwtError(first.error)) return first;
  onRetry?.();
  await new Promise((r) => setTimeout(r, delayMs));
  return run();
}
