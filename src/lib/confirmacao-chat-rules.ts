// Confirmação de agendamento pela conversa: a pergunta é mandada pelo agendador (src/lib/automations.ts); aqui
// só a parte de reconhecer o contexto de uma resposta futura. Sem dependência do servidor, para poder testar.

// O que a Naya perguntou por último (guardado em "payload" da mensagem, pelo deliverToChannel do automation.ts).
export type ConfirmacaoAsk = { appointmentId: string };
export function readConfirmacaoAsk(payload: unknown): ConfirmacaoAsk | null {
  const c = (payload as { confirmacao?: { appointmentId?: unknown } } | null)?.confirmacao;
  return typeof c?.appointmentId === "string" ? { appointmentId: c.appointmentId } : null;
}

import { isConfirm, isDecline } from "@/lib/booking-chat-rules";
import { hasRealName } from "@/lib/lead-rules";

// Atendimento humano em andamento: só uma resposta curta e inequívoca à pergunta de confirmação vira confirmação automática.
// Frases longas, com pergunta ou com recusa ("ok, mas posso mudar o horário?") ficam para o atendente decidir.
const MAX_CONFIRM_WORDS = 4;
const RESSALVA = /\b(mas|porem|nao|remarc\w*|cancel\w*|mud\w*|troc\w*|desmarc\w*)\b/;
export const isPlainConfirm = (text: string) => {
  const t = text.trim();
  const plain = t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return t.length > 0 && !t.includes("?") && t.split(/\s+/).length <= MAX_CONFIRM_WORDS && isConfirm(t) && !isDecline(t) && !RESSALVA.test(plain);
};

const CONFIRMED_FALLBACK = "Prontinho, confirmado! ✅ Te esperamos.";

// Resposta ao "Confirmo" na conversa com a IA. Usa só dados do agendamento confirmado (nome, serviço, dia e hora no fuso da empresa);
// sem dado suficiente, mantém o texto padrão de antes. Nada interno (ids, status, canal) entra na mensagem.
export function confirmedReply(i: { name?: string | null; service?: string | null; startsAt?: string | null; timezone?: string | null }): string {
  const when = i.startsAt ? new Date(i.startsAt) : null;
  if (!when || Number.isNaN(when.getTime())) return CONFIRMED_FALLBACK;
  const tz = i.timezone || "America/Sao_Paulo";
  const day = when.toLocaleDateString("pt-BR", { timeZone: tz, day: "2-digit", month: "2-digit" });
  const hour = when.toLocaleTimeString("pt-BR", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
  const first = hasRealName(i.name) ? i.name!.trim().split(/\s+/)[0] : null;
  const what = i.service?.trim() ? `Seu horário de ${i.service.trim()}` : "Seu horário";
  return `Prontinho${first ? `, ${first}` : ""}! ${what} em ${day} às ${hour} está confirmado ✅ Te esperamos.`;
}
