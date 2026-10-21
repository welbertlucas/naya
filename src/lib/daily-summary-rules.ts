// Regras puras do resumo diário: quando uma empresa deve receber (hora local bate com client_settings.summary_hour)
// e qual é o "dia" dela pra fins de idempotência — sempre no fuso da PRÓPRIA empresa, nunca em UTC nem fixo em
// São Paulo. Sem dependência de servidor/banco, pra poder testar direto — mesmo padrão de core-rules.ts.

export function localHour(now: Date, timezone: string): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(now));
}
export function isSummaryHour(now: Date, timezone: string, hour: number): boolean {
  return localHour(now, timezone) === hour;
}

// "AAAA-MM-DD" no fuso da empresa — é a chave de idempotência (daily_summary_log.day), não um instante UTC.
export function localDay(now: Date, timezone: string): string {
  return now.toLocaleDateString("en-CA", { timeZone: timezone });
}

// Resumo diário com a Agenda desligada (módulo comercial): sem número de agendamento e sem os motivos de "falar hoje" que vêm da Agenda.
export const AGENDA_TALK_REASONS = ["confirmar", "faltou", "sem_agendamento"];
export const talkWithoutAgenda = <T extends { reason: string }>(talk: T[]): T[] => talk.filter((t) => !AGENDA_TALK_REASONS.includes(t.reason));
