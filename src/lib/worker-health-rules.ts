// Regra do batimento do worker (F07-B), pura e sem acesso a banco: usada pelo endpoint /api/health/worker e pelos testes.
// 15 minutos = 3 rodadas de 5 minutos: um atraso ou uma falha isolada não dispara alarme, três seguidas disparam.
export const WORKER_STALE_MS = 15 * 60_000;

export type Heartbeat = { last_started_at: string | null; last_ok_at: string | null };

const age = (iso: string | null, nowMs: number) => (iso ? nowMs - Date.parse(iso) : Infinity);

/**
 * true = em dia. Falha (false) quando:
 *  - não há linha de batimento (migração não aplicada ou linha apagada);
 *  - a última rodada COMEÇOU há mais de 15 min (o worker não executou: cron, URL, segredo, app fora do ar);
 *  - a última rodada SEM ERRO terminou há mais de 15 min (executou e falhou, ou começou e não terminou, várias vezes);
 *  - existe tarefa da fila principal vencida há mais de 15 min (o worker bate, mas a fila não anda).
 * Fila vazia NÃO é erro.
 */
export function workerIsHealthy(hb: Heartbeat | null, hasOverdueTask: boolean, nowMs: number): boolean {
  if (!hb) return false;
  if (age(hb.last_started_at, nowMs) > WORKER_STALE_MS) return false;
  if (age(hb.last_ok_at, nowMs) > WORKER_STALE_MS) return false;
  return !hasOverdueTask;
}
