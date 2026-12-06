// F60 (decisão do dono, 06/12/2026): envio em massa (campanhas e Radar, fila crm_tasks 'mensagem_ia') pelo WhatsApp por QR tem trava.
// - Limite por dia em cada número (padrão 150; só a equipe Naya muda, em channel_bulk_limits). A conta fica no banco (reserve_bulk_send).
// - Ritmo: no máximo 5 mensagens por número a cada rodada da fila (a fila roda a cada 5 minutos), o que dá até 60 por hora.
// O número oficial da Meta, o Instagram e os envios de atendimento, Máquinas, lembretes e pesquisas não passam por esta trava.
export const BULK_DAILY_DEFAULT = 150;
export const BULK_PER_RUN = 5;
export const BULK_GUARDED_KINDS = new Set(["whatsapp_gateway"]);

export const isBulkGuarded = (kind: string | null | undefined) => !!kind && BULK_GUARDED_KINDS.has(kind);

// Em quantos dias uma campanha termina para quem sai pelo QR (o limite do dia é por número; aqui, a conta de um número só).
export function campaignDays(qrContacts: number, dailyLimit: number): number {
  if (qrContacts <= 0) return 0;
  if (dailyLimit <= 0) return Infinity;
  return Math.ceil(qrContacts / dailyLimit);
}

// Texto do aviso antes de disparar (null = nenhum contato sai pelo QR).
export function qrCampaignNotice(qrContacts: number, dailyLimit: number): string | null {
  if (qrContacts <= 0) return null;
  const who = qrContacts === 1 ? "1 contato sai" : `${qrContacts} contatos saem`;
  if (dailyLimit <= 0) return `${who} pelo WhatsApp por QR, que está com o envio em massa pausado pela equipe Naya. Essas mensagens ficam na fila.`;
  const days = campaignDays(qrContacts, dailyLimit);
  const pace = `no máximo ${dailyLimit} por dia em cada número, até ${BULK_PER_RUN} a cada 5 minutos, para proteger o número de bloqueio`;
  return days <= 1
    ? `${who} pelo WhatsApp por QR (${pace}).`
    : `${who} pelo WhatsApp por QR (${pace}). A campanha leva cerca de ${days} dias para terminar.`;
}

// Limite digitado pela equipe Naya: inteiro de 0 (pausado) a 1000 (o mesmo teto do banco). Outro valor = null.
export function parseDailyLimit(raw: string): number | null {
  const t = raw.trim();
  if (!/^\d{1,4}$/.test(t)) return null;
  const n = Number(t);
  return n <= 1000 ? n : null;
}
