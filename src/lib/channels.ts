// Nomes e cores dos canais na tela.
export const CHANNEL_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp", instagram: "Instagram", messenger: "Messenger", telegram: "Telegram", simulado: "Simulador",
};
export const CHANNEL_COLOR: Record<string, string> = {
  whatsapp: "#25a55f", whatsapp_gateway: "#25a55f", instagram: "#d6307a", messenger: "#2f6bff", telegram: "#2a9fd6", simulado: "#6b6178",
};
// Nome de apresentação do canal. O gateway de ensaio aparece como "WhatsApp" e fica fora de CHANNEL_LABEL (que alimenta listas de escolha).
export function channelName(kind: string): string | undefined {
  return CHANNEL_LABEL[kind === "whatsapp_gateway" ? "whatsapp" : kind];
}
export const TALK_REASON: Record<string, string> = {
  insatisfeito: "Insatisfeito", confirmar: "Confirmar horário", faltou: "Faltou", sem_agendamento: "Não agendou",
};
export const APPOINTMENT_STATUS: Record<string, string> = {
  marcado: "Marcado", confirmado: "Confirmado", compareceu: "Compareceu", faltou: "Faltou", cancelado: "Cancelado",
};
export const CONVERSATION_STATUS: Record<string, string> = { ia: "Com a IA", humano: "Com a equipe", encerrada: "Encerrada" };
