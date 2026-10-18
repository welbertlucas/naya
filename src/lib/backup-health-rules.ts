// Regra do batimento do backup diário (F06), pura e sem acesso a banco: usada pelo endpoint /api/health/backup e pelos testes.
// O workflow Backup (.github/workflows/backup.yml) grava o batimento (worker_heartbeats, worker = 'backup') só DEPOIS de gerar e subir o dump.
// 36 horas: o agendador do GitHub atrasa a execução diária (observado: de 4 a 9 horas depois das 06:17 UTC, o maior intervalo entre dois
// backups foi de ~26,5 h em outubro/2026). Uma execução atrasada não dispara alarme; um dia inteiro sem backup, sim.
export const BACKUP_STALE_MS = 36 * 60 * 60_000;

export type BackupHeartbeat = { last_ok_at: string | null };

/**
 * true = em dia. Falha (false) quando:
 *  - não há linha de batimento (o workflow nunca gravou, ou a linha foi apagada);
 *  - last_ok_at está vazio ou ilegível;
 *  - o último backup bem-sucedido terminou há mais de 36 h (workflow parado, falhando ou bloqueado pela cota do Actions).
 */
export function backupIsHealthy(hb: BackupHeartbeat | null, nowMs: number): boolean {
  if (!hb?.last_ok_at) return false;
  const at = Date.parse(hb.last_ok_at);
  if (Number.isNaN(at)) return false;
  return nowMs - at <= BACKUP_STALE_MS;
}
