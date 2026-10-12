// Remarcar e cancelar pela conversa (sem IA): identifica o pedido, mostra qual agendamento (quando há mais de um)
// e, para remarcar, reaproveita a busca de horários livres do agendamento (src/lib/booking-chat-rules.ts).
// Sem dependência do servidor, para poder testar.
import { type BookingSlot, dayLabel } from "@/lib/booking-chat-rules";
import { clean } from "@/lib/reply";

export const wantsCancel = (text: string) => /\b(cancel\w*|desmarc\w*)\b/.test(clean(text));
export const wantsReschedule = (text: string) =>
  /\b(remarc\w*|reschedul\w*|reprogram\w*|trocar (o dia|o horario|de dia|de horario)|mudar (o dia|o horario|de dia|de horario))\b/.test(clean(text));
export type RescheduleAction = "cancelar" | "remarcar";
// Pergunta sobre a regra ("qual a política de cancelamento?"), não pedido para cancelar: quem responde é o Cérebro.
const asksPolicy = (t: string) =>
  /\b(politica|regras?|prazo|prazos|multa|taxa|condicoes|antecedencia|como funciona)\b/.test(t) &&
  !/\b(quero|queria|preciso|precisava|gostaria|vou|pode|poderia|favor)( de)? (cancel\w*|desmarc\w*|remarc\w*)/.test(t);
export const wantsRescheduleFlow = (text: string): RescheduleAction | null =>
  asksPolicy(clean(text)) ? null : wantsCancel(text) ? "cancelar" : wantsReschedule(text) ? "remarcar" : null;

export type UpcomingAppointment = { id: string; offeringId: string | null; offeringName: string; day: string; time: string; professionalId: string | null };
export const appointmentLabel = (a: UpcomingAppointment) => `${a.offeringName || "Horário"}, ${dayLabel(a.day)} às ${a.time}`;
export function appointmentsMessage(action: RescheduleAction, list: UpcomingAppointment[]) {
  const lines = list.map((a, i) => `${i + 1}️⃣ ${appointmentLabel(a)}`);
  return `Qual desses você quer ${action === "cancelar" ? "cancelar" : "remarcar"}?\n\n${lines.join("\n")}\n\nResponda com o número.`;
}
export function chooseAppointment(text: string, list: UpcomingAppointment[]): UpcomingAppointment | null {
  const n = clean(text).match(/^(\d{1,2})\b/);
  return n ? list[Number(n[1]) - 1] ?? null : null;
}

// O que a Naya perguntou por último (guardado em "payload" da resposta), para continuar na próxima mensagem.
export type RescheduleAsk =
  | { step: "escolher_agendamento"; action: RescheduleAction; appointments: UpcomingAppointment[] }
  | { step: "escolher_dia"; appointmentId: string }
  | { step: "escolher_horario"; appointmentId: string; offeringId: string; day: string; slots: BookingSlot[] }
  | { step: "confirmar_cancelar"; appointmentId: string }
  | { step: "confirmar_remarcar"; appointmentId: string; day: string; time: string; professionalId: string };
const STEPS = new Set(["escolher_agendamento", "escolher_dia", "escolher_horario", "confirmar_cancelar", "confirmar_remarcar"]);
export function readRescheduleAsk(payload: unknown): RescheduleAsk | null {
  const r = (payload as { reschedule?: { step?: string } } | null)?.reschedule as RescheduleAsk | undefined;
  return r && STEPS.has(r.step) ? r : null;
}

export const cancelConfirmMessage = (a: UpcomingAppointment) => `Confirma que quer cancelar ${appointmentLabel(a)}? Responda "sim" para confirmar.`;
export const cancelledMessage = (a: UpcomingAppointment) => `Prontinho, cancelei ${appointmentLabel(a)}. Se quiser marcar outro horário, é só me dizer. 😊`;
export const rescheduleConfirmMessage = (offeringName: string, day: string, time: string, professionalName: string | undefined) =>
  `Confirmo remarcar para ${dayLabel(day)} às ${time}${professionalName ? `, com ${professionalName}` : ""}? Responda "sim" para confirmar.`;
export const rescheduledMessage = (offeringName: string, day: string, time: string, professionalName: string | undefined, cancelPolicy: string | null) =>
  [`Prontinho! ✅ Remarquei ${offeringName} para ${dayLabel(day)} às ${time}${professionalName ? `, com ${professionalName}` : ""}.`, cancelPolicy].filter(Boolean).join("\n\n");
// Quando a empresa exige aprovação da equipe: o novo horário já fica reservado, mas só é confirmado de verdade
// depois que alguém da equipe aprovar.
export const rescheduleRequestedMessage = (offeringName: string, day: string, time: string, professionalName: string | undefined) =>
  `Recebi o pedido! 📝 ${offeringName} para ${dayLabel(day)} às ${time}${professionalName ? `, com ${professionalName}` : ""}. Esse horário já ficou reservado; assim que a equipe confirmar, te aviso por aqui. 😊`;
