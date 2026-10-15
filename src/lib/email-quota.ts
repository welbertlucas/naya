import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { quotaConfig, quotaLimits, type QuotaClass, type QuotaScope } from "@/lib/email-quota-rules";

// Reserva atômica de 1 envio na cota GLOBAL do Resend (a chave é única da Naya). Falha do próprio contador NÃO derruba o envio
// (abre): o Resend continua sendo a barreira final (429 de cota esgotada) e o erro fica no log.
export type Reservation = { ok: true; reserved: boolean } | { ok: false; scope: QuotaScope };

export async function reserveEmailQuota(cls: QuotaClass): Promise<Reservation> {
  const cfg = quotaConfig(process.env);
  const { daily, monthly } = quotaLimits(cfg, cls);
  try {
    const { data, error } = await createAdminClient().rpc("reserve_email_quota", { p_daily_limit: daily, p_monthly_limit: monthly, p_warn_pct: cfg.warnPct });
    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row) throw new Error(error?.message ?? "sem resposta");
    if (!row.ok) {
      console.warn(`[email-quota] LIMITE ${row.scope === "monthly" ? "MENSAL" : "DIÁRIO"} atingido (${cls}): dia ${row.daily_used}, mês ${row.monthly_used}. Envio bloqueado.`);
      return { ok: false, scope: row.scope as QuotaScope };
    }
    if (row.warn) console.warn(`[email-quota] AVISO: ${cfg.warnPct}% da cota do Resend usado (dia ${row.daily_used}/${cfg.daily}, mês ${row.monthly_used}/${cfg.monthly}).`);
    return { ok: true, reserved: true };
  } catch (e) {
    console.error(`[email-quota] não foi possível reservar a cota (o envio segue, o Resend é a barreira final): ${(e as Error).message}`);
    return { ok: true, reserved: false };
  }
}

// O Resend não aceitou o envio: devolve a reserva (melhor esforço).
export async function releaseEmailQuota(): Promise<void> {
  try { await createAdminClient().rpc("release_email_quota"); } catch { /* no máximo conta 1 a mais no dia */ }
}
