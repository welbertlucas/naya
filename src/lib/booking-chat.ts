import "server-only";
import {
  bestOffering, bestProfessional, type BookingAsk, bookedMessage, bookingRequestedMessage, type BookingSlot, chooseSlot, confirmMessage,
  inPeriod, isConfirm, isDecline, type Period, parseDay, parsePeriod, slotsMessage,
} from "@/lib/booking-chat-rules";
import { type BookingConfig, bookingConfig, daySlots, openDays, spIso, todayIso } from "@/lib/booking";
import { createAdminClient } from "@/lib/supabase/admin";

// Agendar pela conversa: o cliente diz o que quer solto ("quero limpeza de pele sábado de manhã"), a Naya mostra
// os horários livres de verdade e só marca depois que o cliente confirma. Sem sinal por Pix e sem Google Agenda
// ainda (vêm depois); a trava contra horário duplo é a mesma do banco (exclusão por profissional e horário).
const MAX_SLOTS = 8; // no máximo 8 opções na lista, para não ficar gigante no WhatsApp

export type BookingChatResult = { text: string; booking: BookingAsk | null; ok: boolean };

async function freshSlots(cfg: BookingConfig, offeringId: string, day: string, professionalId: string | null): Promise<BookingSlot[]> {
  const all = await daySlots(cfg, offeringId, day, professionalId, null); // sem token: reservas de outros (e do próprio site) contam
  return all.filter((s) => !s.held && s.professionalId).map((s) => ({ time: s.time, professionalId: s.professionalId as string }));
}

export async function bookingChat(
  clientId: string, slug: string, text: string, pending: BookingAsk | null, contactId: string, conversationId: string, cancelPolicy: string | null,
): Promise<BookingChatResult | null> {
  const cfg = await bookingConfig(slug);
  if (!cfg?.settings.enabled) return null; // agendamento online desligado: mantém o link estático
  const profName = (id: string) => cfg.professionals.find((p) => p.id === id)?.name;
  const offeringName = (id: string) => cfg.offerings.find((o) => o.id === id)?.name ?? "";

  // Serviço e dia já resolvidos: mostra os horários livres de verdade (ou avisa se não tem nenhum).
  const showSlots = async (offeringId: string, day: string, period: Period | null, professionalId: string | null): Promise<BookingChatResult> => {
    if (!openDays(cfg, 400).includes(day)) return { text: `Nesse dia (${day.split("-").reverse().join("/")}) a gente não atende. Quer escolher outro dia?`, booking: null, ok: false };
    let slots = await freshSlots(cfg, offeringId, day, professionalId);
    if (period) { const inP = slots.filter((s) => inPeriod(s.time, period)); if (inP.length) slots = inP; }
    if (!slots.length) return { text: `Não tenho horário livre de ${offeringName(offeringId)} nesse dia${period ? " nesse período" : ""}. Quer tentar outro dia?`, booking: null, ok: false };
    return { text: slotsMessage(offeringName(offeringId), day, slots.slice(0, MAX_SLOTS), cfg.professionals), booking: { step: "escolher", offeringId, day, slots: slots.slice(0, MAX_SLOTS) }, ok: false };
  };

  if (pending?.step === "confirmar") {
    if (isConfirm(text)) {
      const offering = cfg.offerings.find((o) => o.id === pending.offeringId);
      if (!offering) return null;
      const starts = spIso(pending.day, pending.time);
      const { error } = await createAdminClient().from("appointments").insert({
        client_id: clientId, contact_id: contactId, professional_id: pending.professionalId, offering_id: offering.id,
        starts_at: starts, ends_at: new Date(Date.parse(starts) + offering.duration * 60000).toISOString(),
        price: offering.price, source: "ia", conversation_id: conversationId, status: cfg.settings.needsApproval ? "pendente" : "marcado",
      });
      if (error) {
        // Alguém marcou esse horário bem agora (trava do banco): mostra o que sobrou.
        const fresh = await freshSlots(cfg, pending.offeringId, pending.day, null);
        if (!fresh.length) return { text: "Ih, esse horário acabou de ser ocupado, e não sobrou mais nenhum livre nesse dia. Quer tentar outro dia?", booking: null, ok: false };
        return {
          text: `Esse horário acabou de ser ocupado agora mesmo. Ainda sobraram esses:\n\n${slotsMessage(offering.name, pending.day, fresh.slice(0, MAX_SLOTS), cfg.professionals)}`,
          booking: { step: "escolher", offeringId: pending.offeringId, day: pending.day, slots: fresh.slice(0, MAX_SLOTS) }, ok: false,
        };
      }
      const professional = profName(pending.professionalId);
      return {
        text: cfg.settings.needsApproval ? bookingRequestedMessage(offering.name, pending.day, pending.time, professional) : bookedMessage(offering.name, pending.day, pending.time, professional, cancelPolicy),
        booking: null, ok: true,
      };
    }
    if (isDecline(text)) return { text: "Sem problema! Se quiser, é só me dizer outro dia e horário. 😊", booking: null, ok: false };
    // Não confirmou nem recusou claramente: tenta reinterpretar a mensagem como uma nova preferência, abaixo.
  }

  if (pending?.step === "escolher") {
    const chosen = chooseSlot(text, pending.slots);
    if (chosen) return { text: confirmMessage(offeringName(pending.offeringId), pending.day, chosen.time, profName(chosen.professionalId)), booking: { step: "confirmar", offeringId: pending.offeringId, day: pending.day, time: chosen.time, professionalId: chosen.professionalId }, ok: false };
    if (isDecline(text)) return { text: "Sem problema! Se quiser, é só me dizer outro dia e horário. 😊", booking: null, ok: false };
    // Não escolheu um número válido: tenta reinterpretar como uma nova preferência, abaixo.
  }

  // Só faltava o serviço ou o dia (nunca os dois): a resposta agora deve trazer o que faltou. Guarda o que já sabia
  // (período e profissional citados na mensagem original também entram, se houver) e completa com a mensagem nova.
  if (pending?.step === "faltando") {
    const offeringId = pending.offeringId ?? bestOffering(text, cfg.offerings) ?? (cfg.offerings.length === 1 ? cfg.offerings[0].id : null);
    const day = pending.day ?? parseDay(text, todayIso());
    if (!offeringId && !day) return null; // ainda não entendeu nem um nem outro: desiste e cai no link estático
    const period = pending.period ?? parsePeriod(text);
    const professionalId = pending.professionalId ?? bestProfessional(text, cfg.professionals);
    if (!offeringId) return { text: "Qual serviço você quer marcar?", booking: { step: "faltando", offeringId: null, day, period, professionalId }, ok: false };
    if (!day) return { text: `Para qual dia você quer marcar ${offeringName(offeringId)}?`, booking: { step: "faltando", offeringId, day: null, period, professionalId }, ok: false };
    return showSlots(offeringId, day, period, professionalId);
  }

  // Começa (ou recomeça) a partir do que a pessoa disse: serviço, dia, período do dia e, se citar, o profissional.
  const offeringId = bestOffering(text, cfg.offerings) ?? (cfg.offerings.length === 1 ? cfg.offerings[0].id : null);
  const day = parseDay(text, todayIso());
  if (!offeringId && !day) return null; // não entendeu nem o serviço nem o dia: mantém o link estático
  const period = parsePeriod(text);
  const professionalId = bestProfessional(text, cfg.professionals);
  if (!offeringId) return { text: "Qual serviço você quer marcar?", booking: { step: "faltando", offeringId: null, day, period, professionalId }, ok: false };
  if (!day) return { text: `Para qual dia você quer marcar ${offeringName(offeringId)}?`, booking: { step: "faltando", offeringId, day: null, period, professionalId }, ok: false };
  return showSlots(offeringId, day, period, professionalId);
}
