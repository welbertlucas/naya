import { describe, expect, it } from "vitest";
import {
  bestOffering, bestProfessional, bookedMessage, bookingRequestedMessage, chooseSlot, confirmMessage, dayLabel, inPeriod, isConfirm, isDecline,
  parseDay, parsePeriod, readBookingAsk, slotsMessage,
} from "@/lib/booking-chat-rules";

const TER = "2026-10-20"; // uma terça-feira

describe("Dia pedido na conversa", () => {
  it("hoje, amanhã e depois de amanhã", () => {
    expect(parseDay("quero hoje de tarde", TER)).toBe("2026-10-20");
    expect(parseDay("pode ser amanhã?", TER)).toBe("2026-10-21");
    expect(parseDay("depois de amanhã de manhã", TER)).toBe("2026-10-22");
  });
  it("nome do dia da semana: a próxima ocorrência a partir de hoje", () => {
    expect(parseDay("sábado de manhã", TER)).toBe("2026-10-24"); // próximo sábado
    expect(parseDay("pode ser terça mesmo?", TER)).toBe("2026-10-20"); // hoje já é terça
    expect(parseDay("terça que vem", TER)).toBe("2026-10-27"); // pula a de hoje
    expect(parseDay("segunda-feira à tarde", TER)).toBe("2026-10-26");
  });
  it("sem pista de dia, não decide", () => {
    expect(parseDay("quero limpeza de pele", TER)).toBeNull();
    expect(parseDay("quanto custa?", TER)).toBeNull();
  });
  it("formata o dia por extenso", () => {
    expect(dayLabel("2026-10-24")).toBe("sábado (24/10)");
  });
});

describe("Período do dia", () => {
  it("reconhece manhã, tarde e noite sem confundir com 'amanhã'", () => {
    expect(parsePeriod("de manhã")).toBe("manha");
    expect(parsePeriod("à tarde")).toBe("tarde");
    expect(parsePeriod("de noite")).toBe("noite");
    expect(parsePeriod("amanhã de manhã")).toBe("manha"); // não confunde "amanhã" com "manhã"
    expect(parsePeriod("amanhã")).toBeNull();
  });
  it("classifica um horário dentro do período", () => {
    expect(inPeriod("09:00", "manha")).toBe(true);
    expect(inPeriod("12:00", "manha")).toBe(false);
    expect(inPeriod("14:00", "tarde")).toBe(true);
    expect(inPeriod("19:00", "noite")).toBe(true);
    expect(inPeriod("11:59", "tarde")).toBe(false);
  });
});

describe("Serviço e profissional citados", () => {
  const offerings = [{ id: "1", name: "Limpeza de pele" }, { id: "2", name: "Avaliação de pele" }, { id: "3", name: "Drenagem linfática" }];
  const pros = [{ id: "a", name: "Ana" }, { id: "b", name: "Beatriz Souza" }];
  it("acha o serviço quando não há empate", () => {
    expect(bestOffering("quero fazer uma drenagem", offerings)).toBe("3");
    expect(bestOffering("quero limpeza de pele", offerings)).toBe("1");
  });
  it("não decide quando fica empatado ou não bate com nada", () => {
    expect(bestOffering("quero uma avaliação de pele", offerings)).toBe("2");
    expect(bestOffering("quero algo pra pele", offerings)).toBeNull(); // "pele" empata limpeza e avaliação
    expect(bestOffering("quero massagem", offerings)).toBeNull();
  });
  it("acha o profissional pelo nome", () => {
    expect(bestProfessional("com a Ana, por favor", pros)).toBe("a");
    expect(bestProfessional("pode ser com a Beatriz", pros)).toBe("b");
    expect(bestProfessional("qualquer um", pros)).toBeNull();
  });
});

describe("Confirmar, recusar e escolher da lista", () => {
  it("reconhece confirmação e recusa", () => {
    for (const t of ["sim", "Sim!", "confirmo", "pode confirmar", "isso mesmo", "ok"]) expect(isConfirm(t)).toBe(true);
    expect(isConfirm("não")).toBe(false);
    for (const t of ["não", "deixa pra lá", "cancela", "mudei de ideia", "quero outro horário"]) expect(isDecline(t)).toBe(true);
    expect(isDecline("sim")).toBe(false);
  });
  it("escolhe o horário pelo número da lista", () => {
    const slots = [{ time: "09:00", professionalId: "a" }, { time: "09:30", professionalId: "b" }];
    expect(chooseSlot("2", slots)).toEqual({ time: "09:30", professionalId: "b" });
    expect(chooseSlot("2 por favor", slots)).toEqual({ time: "09:30", professionalId: "b" });
    expect(chooseSlot("9", slots)).toBeNull();
    expect(chooseSlot("quero o segundo", slots)).toBeNull();
  });
  it("lê o agendamento em andamento guardado na resposta anterior", () => {
    expect(readBookingAsk({ booking: { step: "confirmar", offeringId: "1", day: "2026-10-24", time: "09:00", professionalId: "a" } }))
      .toEqual({ step: "confirmar", offeringId: "1", day: "2026-10-24", time: "09:00", professionalId: "a" });
    expect(readBookingAsk({ layer: "menu" })).toBeNull();
    expect(readBookingAsk(null)).toBeNull();
  });
  it("lê também o passo 'faltando', quando só o serviço ou só o dia foi entendido", () => {
    expect(readBookingAsk({ booking: { step: "faltando", offeringId: null, day: "2026-10-24", period: "manha", professionalId: null } }))
      .toEqual({ step: "faltando", offeringId: null, day: "2026-10-24", period: "manha", professionalId: null });
    expect(readBookingAsk({ booking: { step: "faltando", offeringId: "1", day: null, period: null, professionalId: "a" } }))
      .toEqual({ step: "faltando", offeringId: "1", day: null, period: null, professionalId: "a" });
  });
});

describe("Mensagens", () => {
  const pros = [{ id: "a", name: "Ana" }];
  it("lista os horários numerados", () => {
    expect(slotsMessage("Limpeza de pele", "2026-10-24", [{ time: "09:00", professionalId: "a" }], pros))
      .toBe("Horários livres para Limpeza de pele, sábado (24/10):\n\n1️⃣ 09:00 · Ana\n\nResponda com o número.");
  });
  it("pede a confirmação e avisa que marcou", () => {
    expect(confirmMessage("Limpeza de pele", "2026-10-24", "09:00", "Ana")).toContain('Responda "sim"');
    expect(bookedMessage("Limpeza de pele", "2026-10-24", "09:00", "Ana", "Cancele com 24h de antecedência."))
      .toBe("Prontinho! ✅ Agendei Limpeza de pele para sábado (24/10) às 09:00, com Ana.\n\nCancele com 24h de antecedência.");
  });
  it("quando precisa de aprovação, avisa que ficou reservado e não confirmado", () => {
    const msg = bookingRequestedMessage("Limpeza de pele", "2026-10-24", "09:00", "Ana");
    expect(msg).toContain("Recebi seu pedido");
    expect(msg).toContain("já ficou reservado");
    expect(msg).not.toContain("Agendei");
  });
});
