import "server-only";
import { bestProfessional, type BookingSlot, chooseSlot, inPeriod, isConfirm, isDecline, parseDay, parsePeriod, slotsMessage } from "@/lib/booking-chat-rules";
import { type BookingConfig, bookingConfig, daySlots, openDays, spIso, todayIso } from "@/lib/booking";
import {
  appointmentsMessage, cancelConfirmMessage, cancelledMessage, chooseAppointment, type RescheduleAction, type RescheduleAsk, rescheduleConfirmMessage,
  rescheduledMessage, rescheduleRequestedMessage, type UpcomingAppointment, wantsRescheduleFlow,
} from "@/lib/reschedule-chat-rules";
import { createAdminClient } from "@/lib/supabase/admin";

// Remarcar e cancelar pela conversa: o cliente já tem um horário marcado (agendado pela Naya, pela equipe ou pela
// página pública). Cancelar pede confirmação; remarcar reaproveita a busca de horários livres do novo agendamento.
// Segue a mesma trava do banco contra horário duplo. Desligado quando o agendamento online da empresa está desligado.
const MAX_SLOTS = 8;

export type RescheduleChatResult = { text: string; reschedule: RescheduleAsk | null; ok: boolean };

async function upcomingAppointments(clientId: string, contactId: string): Promise<UpcomingAppointment[]> {
  const { data } = await createAdminClient().from("appointments")
    .select("id, starts_at, professional_id, offering_id, offerings:offerings!appointments_offering_id_fkey(name)")
    .eq("client_id", clientId).eq("contact_id", contactId).neq("status", "cancelado").gt("starts_at", new Date().toISOString()).order("starts_at").limit(5);
  return (data ?? []).map((a) => {
    const iso = new Date(a.starts_at as string);
    return {
      id: a.id as string, offeringId: a.offering_id as string | null, offeringName: (a.offerings as unknown as { name: string } | null)?.name ?? "Horário",
      day: iso.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }), time: iso.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }),
      professionalId: a.professional_id as string | null,
    };
  });
}
async function freshSlots(cfg: BookingConfig, offeringId: string, day: string, professionalId: string | null): Promise<BookingSlot[]> {
  const all = await daySlots(cfg, offeringId, day, professionalId, null);
  return all.filter((s) => !s.held && s.professionalId).map((s) => ({ time: s.time, professionalId: s.professionalId as string }));
}
// Some por trás de client_id + contact_id: nunca mexe num agendamento de outra empresa ou de outro cliente.
async function cancelAppointment(clientId: string, contactId: string, appointmentId: string) {
  const { error } = await createAdminClient().from("appointments").update({ status: "cancelado", cancel_reason: "Cancelado pelo cliente na conversa" })
    .eq("id", appointmentId).eq("client_id", clientId).eq("contact_id", contactId);
  return !error;
}
async function moveAppointment(clientId: string, contactId: string, appointmentId: string, newStartsAt: string, durationMs: number, needsApproval: boolean) {
  const { error } = await createAdminClient().from("appointments")
    .update({ starts_at: newStartsAt, ends_at: new Date(Date.parse(newStartsAt) + durationMs).toISOString(), status: needsApproval ? "pendente" : "marcado" })
    .eq("id", appointmentId).eq("client_id", clientId).eq("contact_id", contactId);
  return error;
}

// Chamado quando outro fluxo (confirmação de agendamento) já sabe que o cliente não vai conseguir ir a um
// agendamento específico: pula direto pro "confirma que quer cancelar?", sem perguntar qual (já se sabe qual) nem
// adivinhar a intenção por palavra-chave. Mesmo texto, mesma máquina de estados (RescheduleAsk) e mesma trava de
// confirmação antes de mexer de verdade que o resto deste arquivo já usa — não é um mecanismo novo.
export async function declineAppointment(clientId: string, slug: string, contactId: string, appointmentId: string): Promise<RescheduleChatResult | null> {
  const cfg = await bookingConfig(slug);
  if (!cfg?.settings.enabled) return null;
  const upcoming = await upcomingAppointments(clientId, contactId);
  const a = upcoming.find((x) => x.id === appointmentId);
  if (!a) return null;
  return { text: cancelConfirmMessage(a), reschedule: { step: "confirmar_cancelar", appointmentId: a.id }, ok: false };
}

// "2 = reagendar" na resposta à confirmação: começa o remarcar JÁ do agendamento da pergunta (sem perguntar qual), com o mesmo texto, a mesma busca de horários livres e a mesma
// confirmação antes de mexer de verdade do resto deste arquivo. Reaproveita o passo "escolher_agendamento" com um agendamento só (o "1" escolhe esse). null = agendamento online desligado ou
// agendamento que não é mais deste cliente.
export async function rescheduleAppointment(clientId: string, slug: string, contactId: string, appointmentId: string): Promise<RescheduleChatResult | null> {
  const cfg = await bookingConfig(slug);
  if (!cfg?.settings.enabled) return null;
  const a = (await upcomingAppointments(clientId, contactId)).find((x) => x.id === appointmentId);
  if (!a) return null;
  return rescheduleChat(clientId, slug, contactId, "1", { step: "escolher_agendamento", action: "remarcar", appointments: [a] }, null);
}

export async function rescheduleChat(
  clientId: string, slug: string, contactId: string, text: string, pending: RescheduleAsk | null, cancelPolicy: string | null,
): Promise<RescheduleChatResult | null> {
  const cfg = await bookingConfig(slug);
  if (!cfg?.settings.enabled) return null; // agendamento online desligado: a Naya não mexe na agenda sozinha
  const upcoming = await upcomingAppointments(clientId, contactId);
  const profName = (id: string | null) => (id ? cfg.professionals.find((p) => p.id === id)?.name : undefined);
  const findCurrent = (id: string) => upcoming.find((a) => a.id === id) ?? null;
  const notFound = { text: "Não achei mais esse agendamento (talvez já tenha sido cancelado ou mudado). Posso ajudar com outra coisa?", reschedule: null, ok: false } as const;

  async function startAction(action: RescheduleAction, a: UpcomingAppointment): Promise<RescheduleChatResult> {
    if (action === "cancelar") return { text: cancelConfirmMessage(a), reschedule: { step: "confirmar_cancelar", appointmentId: a.id }, ok: false };
    if (!a.offeringId) return { text: "Para remarcar esse, fale direto com a equipe por aqui. 😊", reschedule: null, ok: false };
    // Tenta achar o novo dia já na mesma mensagem ("quero remarcar para sábado de manhã").
    const day = parseDay(text, todayIso());
    // Sem dia na mensagem: pergunta e GUARDA a pergunta (escolher_dia), para a próxima resposta ("sábado de manhã") continuar este mesmo remarcar.
    if (!day) return { text: `Para quando você quer remarcar ${a.offeringName.toLowerCase()}? Me diga o dia (ex.: "sábado" ou "amanhã").`, reschedule: { step: "escolher_dia", appointmentId: a.id }, ok: false };
    if (!openDays(cfg!, 400).includes(day)) return { text: `Nesse dia (${day.split("-").reverse().join("/")}) a gente não atende. Quer escolher outro dia?`, reschedule: null, ok: false };
    const professionalId = bestProfessional(text, cfg!.professionals) ?? a.professionalId;
    const period = parsePeriod(text);
    let slots = await freshSlots(cfg!, a.offeringId, day, professionalId);
    if (period) { const inP = slots.filter((s) => inPeriod(s.time, period)); if (inP.length) slots = inP; }
    if (!slots.length) return { text: `Não tenho horário livre nesse dia${period ? " nesse período" : ""}. Quer tentar outro dia?`, reschedule: null, ok: false };
    return {
      text: slotsMessage(a.offeringName, day, slots.slice(0, MAX_SLOTS), cfg!.professionals),
      reschedule: { step: "escolher_horario", appointmentId: a.id, offeringId: a.offeringId, day, slots: slots.slice(0, MAX_SLOTS) }, ok: false,
    };
  }

  if (pending?.step === "confirmar_cancelar") {
    const a = findCurrent(pending.appointmentId);
    if (!a) return notFound;
    if (isConfirm(text)) {
      const ok = await cancelAppointment(clientId, contactId, a.id);
      return ok ? { text: cancelledMessage(a), reschedule: null, ok: true } : { text: "Não consegui cancelar agora. Pode falar com a equipe? 😊", reschedule: null, ok: false };
    }
    if (isDecline(text)) return { text: "Tudo bem, deixei como está. 😊", reschedule: null, ok: false };
    // Não confirmou nem recusou: tenta reinterpretar a mensagem como um pedido novo, mais abaixo.
  }

  if (pending?.step === "confirmar_remarcar") {
    const a = findCurrent(pending.appointmentId);
    if (!a) return notFound;
    if (isConfirm(text)) {
      const offering = cfg.offerings.find((o) => o.id === a.offeringId);
      const starts = spIso(pending.day, pending.time);
      const error = await moveAppointment(clientId, contactId, a.id, starts, (offering?.duration ?? 60) * 60000, cfg.settings.needsApproval);
      if (error) {
        const fresh = await freshSlots(cfg, a.offeringId ?? "", pending.day, null);
        if (!fresh.length) return { text: "Esse horário acabou de ser ocupado, e não sobrou outro livre nesse dia. Quer tentar outro dia?", reschedule: null, ok: false };
        return {
          text: `Esse horário acabou de ser ocupado agora mesmo. Ainda sobraram esses:\n\n${slotsMessage(a.offeringName, pending.day, fresh.slice(0, MAX_SLOTS), cfg.professionals)}`,
          reschedule: { step: "escolher_horario", appointmentId: a.id, offeringId: a.offeringId ?? "", day: pending.day, slots: fresh.slice(0, MAX_SLOTS) }, ok: false,
        };
      }
      const professional = profName(pending.professionalId);
      return {
        text: cfg.settings.needsApproval ? rescheduleRequestedMessage(a.offeringName, pending.day, pending.time, professional) : rescheduledMessage(a.offeringName, pending.day, pending.time, professional, cancelPolicy),
        reschedule: null, ok: true,
      };
    }
    if (isDecline(text)) return { text: "Tudo bem, deixei como estava. 😊", reschedule: null, ok: false };
  }

  if (pending?.step === "escolher_dia") {
    const a = findCurrent(pending.appointmentId);
    if (!a) return notFound;
    if (isDecline(text)) return { text: "Tudo bem, deixei como estava. 😊", reschedule: null, ok: false };
    if (parseDay(text, todayIso())) return startAction("remarcar", a); // o dia veio: segue o remarcar de sempre (horários livres, confirmação)
    // Sem dia nesta mensagem: tenta reinterpretar como um pedido novo, mais abaixo.
  }

  if (pending?.step === "escolher_horario") {
    const a = findCurrent(pending.appointmentId);
    if (!a) return notFound;
    const chosen = chooseSlot(text, pending.slots);
    if (chosen) return {
      text: rescheduleConfirmMessage(a.offeringName, pending.day, chosen.time, profName(chosen.professionalId)),
      reschedule: { step: "confirmar_remarcar", appointmentId: a.id, day: pending.day, time: chosen.time, professionalId: chosen.professionalId }, ok: false,
    };
    if (isDecline(text)) return { text: "Tudo bem, deixei como estava. 😊", reschedule: null, ok: false };
  }

  if (pending?.step === "escolher_agendamento") {
    const chosen = chooseAppointment(text, pending.appointments);
    if (chosen) return startAction(pending.action, chosen);
    if (isDecline(text)) return { text: "Tudo bem! Se precisar, é só me chamar. 😊", reschedule: null, ok: false };
    // Não escolheu um número válido: tenta reinterpretar como um pedido novo, abaixo.
  }

  const action = wantsRescheduleFlow(text);
  if (!action) return null;
  if (!upcoming.length) return { text: "Não encontrei nenhum horário marcado no seu nome. Quer agendar um novo?", reschedule: null, ok: false };
  if (upcoming.length > 1) return { text: appointmentsMessage(action, upcoming), reschedule: { step: "escolher_agendamento", action, appointments: upcoming }, ok: false };
  return startAction(action, upcoming[0]);
}
