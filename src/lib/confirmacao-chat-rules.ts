// Confirmação de agendamento pela conversa: a pergunta é mandada pelo agendador (src/lib/automations.ts); aqui
// só a parte de reconhecer o contexto de uma resposta futura. Sem dependência do servidor, para poder testar.

// O que a Naya perguntou por último (guardado em "payload" da mensagem, pelo deliverToChannel do automation.ts).
export type ConfirmacaoAsk = { appointmentId: string };
export function readConfirmacaoAsk(payload: unknown): ConfirmacaoAsk | null {
  const c = (payload as { confirmacao?: { appointmentId?: unknown } } | null)?.confirmacao;
  return typeof c?.appointmentId === "string" ? { appointmentId: c.appointmentId } : null;
}
