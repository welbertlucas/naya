// Nomes e cores dos canais na tela.
export const CHANNEL_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp", instagram: "Instagram", messenger: "Messenger", site: "Chat do site", telegram: "Telegram", discord: "Discord",
  google_chat: "Google Chat", clickup: "ClickUp Chat", simulado: "Simulador",
};
export const CHANNEL_COLOR: Record<string, string> = {
  whatsapp: "#25a55f", instagram: "#d6307a", messenger: "#2f6bff", site: "#6b46e5", telegram: "#2a9fd6", discord: "#5865f2",
  google_chat: "#00ac47", clickup: "#7b68ee", simulado: "#6b6178",
};
export const TALK_REASON: Record<string, string> = {
  insatisfeito: "Insatisfeito", confirmar: "Confirmar horário", faltou: "Faltou", sem_agendamento: "Não agendou",
};
export const APPOINTMENT_STATUS: Record<string, string> = {
  marcado: "Marcado", confirmado: "Confirmado", compareceu: "Compareceu", faltou: "Faltou", cancelado: "Cancelado",
};
export const CONVERSATION_STATUS: Record<string, string> = { ia: "Com a IA", humano: "Com a equipe", encerrada: "Encerrada" };
