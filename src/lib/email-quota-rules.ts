// Regras puras da cota global de e-mail (F21): limites vindos do ambiente, reserva para e-mail operacional e quando tentar de novo.
// Defaults = Resend Free (100/dia e 3.000/mês para a plataforma toda). Plano maior: mude as variáveis, nenhum código.
export type QuotaScope = "daily" | "monthly";
// "bulk" = marketing (máquinas, envio individual, teste); "operational" = resumo diário e questionário. O bulk deixa uma reserva
// livre para o operacional, que não pode ficar sem cota porque uma campanha encheu o dia.
export type QuotaClass = "bulk" | "operational";
export type QuotaConfig = { daily: number; monthly: number; reserveDaily: number; warnPct: number };

const num = (v: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number(v);
  return v !== undefined && v.trim() !== "" && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

export function quotaConfig(env: Record<string, string | undefined>): QuotaConfig {
  const daily = num(env.EMAIL_GLOBAL_DAILY_LIMIT, 100, 1, 1_000_000);
  const monthly = num(env.EMAIL_GLOBAL_MONTHLY_LIMIT, 3000, 1, 100_000_000);
  // A reserva nunca zera o marketing: no máximo metade do dia.
  const reserveDaily = Math.min(num(env.EMAIL_OPERATIONAL_RESERVE_DAILY, 20, 0, 1_000_000), Math.floor(daily / 2));
  return { daily, monthly, reserveDaily, warnPct: num(env.EMAIL_QUOTA_WARN_PCT, 80, 1, 100) };
}

// Tetos efetivos por classe. A reserva mensal é a diária × 30, limitada a metade do mês.
export function quotaLimits(c: QuotaConfig, cls: QuotaClass): { daily: number; monthly: number } {
  if (cls === "operational") return { daily: c.daily, monthly: c.monthly };
  return { daily: c.daily - c.reserveDaily, monthly: c.monthly - Math.min(c.reserveDaily * 30, Math.floor(c.monthly / 2)) };
}

export const quotaMessage = (scope: QuotaScope) =>
  scope === "monthly"
    ? "O limite mensal de e-mails da plataforma foi atingido. O envio volta no próximo mês."
    : "O limite diário de e-mails da plataforma foi atingido. O envio volta amanhã.";

// Quando vale tentar de novo: 12:00 UTC (09:00 em Brasília) do próximo dia (diário) ou do dia 1 do próximo mês (mensal).
export function quotaRetryAt(scope: QuotaScope, now: Date): Date {
  return scope === "monthly"
    ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 12))
    : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 12));
}
