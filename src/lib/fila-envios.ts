// Fila de envios (R5, docs/DESENHO_RADAR_CAMPANHAS.md): de onde veio cada mensagem da IA que está na fila. Sem dependência do servidor, para poder testar.
// Os motivos abaixo são os que cada tela grava em crm_tasks.reason; qualquer outro motivo, sem campanha, veio de uma lista do Radar (o botão "Colocar na fila da IA", que saiu).
const KNOWN_REASON = [/^Campanha: /, /^Pesquisa: /, /^Convite para indicar$/];

export function sendOrigin(t: { campaign_id: string | null; reason: string | null }, campaignName: string | null): string {
  if (t.campaign_id) return `Campanha: ${campaignName ?? "campanha apagada"}`;
  const reason = t.reason?.trim() ?? "";
  if (reason && KNOWN_REASON.some((r) => r.test(reason))) return reason;
  return reason ? `Enviada pelo Radar · ${reason}` : "Enviada pelo Radar";
}

export const SEND_STATUS: Record<string, string> = {
  fila: "Na fila", processando: "Enviando…", enviada: "Enviada pela IA", feita: "Feita", cancelada: "Cancelada", falhou: "Não enviada",
};
