// Campanha de e-mail (M1, docs/DESENHO_RADAR_CAMPANHAS.md): a campanha usa o motor do E-mail Marketing criando uma máquina de uso único ligada a ela (automations.campaign_id).
// Regras puras, sem servidor, para a ação e os testes.
import { EMAIL_LIMITS, type Schedule } from "@/lib/email-marketing-rules";

// Nome da máquina de campanha: o nome da campanha cortado + parte do id, para nunca repetir (o banco exige nome único entre as máquinas de e-mail da empresa) e caber no limite.
export function campaignMachineName(name: string, campaignId: string): string {
  const suffix = ` · ${campaignId.slice(0, 8)}`;
  const base = `Campanha: ${name.trim() || "sem nome"}`;
  return base.slice(0, EMAIL_LIMITS.maxName - suffix.length).trimEnd() + suffix;
}

// Quando a máquina da campanha roda: "agora" (a rodada começa já) ou uma data (a rodada começa nela). Nunca recorrente: campanha é envio de uma vez.
export function campaignSchedule(sendAfterIso: string | null): Schedule {
  return sendAfterIso ? { mode: "agendado", at: sendAfterIso } : { mode: "agora" };
}

// Estados dos envios de e-mail de uma campanha, na ordem da tela de resultado.
export const EMAIL_RUN_LABEL: Record<string, string> = { agendado: "Na fila", processando: "Enviando", enviado: "Enviados", pulado: "Pulados", falhou: "Não enviados", cancelado: "Cancelados" };
