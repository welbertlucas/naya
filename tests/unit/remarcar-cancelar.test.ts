import { describe, expect, it } from "vitest";
import {
  appointmentLabel, appointmentsMessage, cancelConfirmMessage, cancelledMessage, chooseAppointment, readRescheduleAsk,
  rescheduleConfirmMessage, rescheduledMessage, rescheduleRequestedMessage, wantsRescheduleFlow, type UpcomingAppointment,
} from "@/lib/reschedule-chat-rules";
import { decideReply, type Knowledge, type ReplySettings } from "@/lib/reply";

const A: UpcomingAppointment = { id: "1", offeringId: "o1", offeringName: "Limpeza de pele", day: "2026-10-24", time: "09:00", professionalId: "a" };
const B: UpcomingAppointment = { id: "2", offeringId: "o2", offeringName: "Drenagem linfática", day: "2026-10-25", time: "14:00", professionalId: "b" };

describe("Pedido de cancelar ou remarcar", () => {
  it("reconhece cada um sem confundir", () => {
    expect(wantsRescheduleFlow("quero cancelar meu horário")).toBe("cancelar");
    expect(wantsRescheduleFlow("preciso desmarcar")).toBe("cancelar");
    expect(wantsRescheduleFlow("quero remarcar para outro dia")).toBe("remarcar");
    expect(wantsRescheduleFlow("posso trocar o horário?")).toBe("remarcar");
    expect(wantsRescheduleFlow("quanto custa a limpeza de pele?")).toBeNull();
  });
  it("pergunta sobre a política não vira pedido de cancelar/remarcar (6.5.2)", () => {
    expect(wantsRescheduleFlow("Qual é a política de cancelamento e remarcação?")).toBeNull();
    expect(wantsRescheduleFlow("qual o prazo para cancelar?")).toBeNull();
    expect(wantsRescheduleFlow("como funciona o cancelamento?")).toBeNull();
    expect(wantsRescheduleFlow("quero cancelar, qual o prazo?")).toBe("cancelar");
    expect(wantsRescheduleFlow("cancela meu horário de amanhã")).toBe("cancelar");
  });
  it("a política existente no Cérebro é a resposta (não o fluxo de agenda)", () => {
    const k: Knowledge = {
      company: "Studio Exemplo", assistant: "Naya", bookingUrl: null, faqs: [],
      topics: { cancelamento: "Cancelamento ou remarcação sem custo com 24h de antecedência." },
      offerings: [{ name: "Limpeza de pele", price: "R$ 180,00" }],
    };
    const s: ReplySettings = { mode: "cerebro_primeiro", menu: true, options: ["agendar", "precos", "endereco", "pagamento", "equipe"], greeting: null, aiAvailable: true };
    const q = "Qual é a política de cancelamento e remarcação?";
    expect(wantsRescheduleFlow(q)).toBeNull();
    expect(decideReply(q, [], k, s)).toMatchObject({ layer: "cerebro", text: k.topics.cancelamento });
    expect(decideReply("Quanto custa a limpeza de pele?", [], k, s).text).toContain("R$ 180,00");
    expect(wantsRescheduleFlow("quero agendar amanhã às 15h")).toBeNull(); // continua no fluxo de agenda (core.ts), não no de cancelar
  });
});

describe("Lista de agendamentos e escolha", () => {
  it("monta a lista numerada e lê a escolha", () => {
    expect(appointmentLabel(A)).toBe("Limpeza de pele, sábado (24/10) às 09:00");
    expect(appointmentsMessage("cancelar", [A, B])).toBe(
      "Qual desses você quer cancelar?\n\n1️⃣ Limpeza de pele, sábado (24/10) às 09:00\n2️⃣ Drenagem linfática, domingo (25/10) às 14:00\n\nResponda com o número.",
    );
    expect(chooseAppointment("2", [A, B])).toEqual(B);
    expect(chooseAppointment("2 por favor", [A, B])).toEqual(B);
    expect(chooseAppointment("9", [A, B])).toBeNull();
    expect(chooseAppointment("o segundo", [A, B])).toBeNull();
  });
  it("lê o que ficou pendente na resposta anterior", () => {
    expect(readRescheduleAsk({ reschedule: { step: "confirmar_cancelar", appointmentId: "1" } })).toEqual({ step: "confirmar_cancelar", appointmentId: "1" });
    expect(readRescheduleAsk({ reschedule: { step: "escolher_agendamento", action: "cancelar", appointments: [A] } })).toEqual({ step: "escolher_agendamento", action: "cancelar", appointments: [A] });
    expect(readRescheduleAsk({ layer: "menu" })).toBeNull();
    expect(readRescheduleAsk(null)).toBeNull();
  });
});

describe("Mensagens", () => {
  it("confirma e avisa o cancelamento", () => {
    expect(cancelConfirmMessage(A)).toContain('Responda "sim"');
    expect(cancelledMessage(A)).toContain("cancelei Limpeza de pele");
  });
  it("confirma e avisa a remarcação, com a política quando houver", () => {
    expect(rescheduleConfirmMessage("Limpeza de pele", "2026-10-24", "09:00", "Ana")).toContain('Responda "sim"');
    expect(rescheduledMessage("Limpeza de pele", "2026-10-24", "09:00", "Ana", "Cancele com 24h de antecedência."))
      .toBe("Prontinho! ✅ Remarquei Limpeza de pele para sábado (24/10) às 09:00, com Ana.\n\nCancele com 24h de antecedência.");
    expect(rescheduledMessage("Limpeza de pele", "2026-10-24", "09:00", undefined, null)).toBe("Prontinho! ✅ Remarquei Limpeza de pele para sábado (24/10) às 09:00.");
  });
  it("quando precisa de aprovação, avisa que ficou reservado e não confirmado", () => {
    const msg = rescheduleRequestedMessage("Limpeza de pele", "2026-10-24", "09:00", "Ana");
    expect(msg).toContain("Recebi o pedido");
    expect(msg).toContain("já ficou reservado");
    expect(msg).not.toContain("Remarquei");
  });
});
