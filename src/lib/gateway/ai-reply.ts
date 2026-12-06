// F44 T8: a IA responde pelo gateway só nos canais com channels.settings.ai_reply === true (desligado por padrão; sem migração).
// Flag desligada: a rota só grava, como antes. Regras puras (sem server-only): servem à rota do webhook, à gravação da opção e à tela.
export const aiReplyEnabled = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && !Array.isArray(settings) && (settings as Record<string, unknown>).ai_reply === true;

// F55 (a): ligar/desligar a resposta da IA neste canal (Configurações → Canais). MESCLA em channels.settings: liga = ai_reply true; desliga = remove
// só a chave. Todas as outras chaves (presence, f44_*...) passam intactas. Entrada que não é objeto vira {} (nada a preservar).
export function mergeAiReply(settings: unknown, on: boolean): Record<string, unknown> {
  const base = settings && typeof settings === "object" && !Array.isArray(settings) ? { ...(settings as Record<string, unknown>) } : {};
  if (on) base.ai_reply = true;
  else delete base.ai_reply;
  return base;
}
