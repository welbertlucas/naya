import { describe, expect, it } from "vitest";
import { contactName, parseDay, parseIntent, parseTime } from "@/lib/assistant-parse";

const today = "2026-09-25"; // sexta-feira

describe("Peça para a Naya: datas e horas", () => {
  it("hoje, amanhã, dia da semana, dd/mm e 'dia 12'", () => {
    expect(parseDay("agenda de hoje", today)).toBe("2026-09-25");
    expect(parseDay("amanhã", today)).toBe("2026-09-26");
    expect(parseDay("depois de amanhã", today)).toBe("2026-09-27");
    expect(parseDay("na terça", today)).toBe("2026-09-29");
    expect(parseDay("sexta-feira", today)).toBe("2026-10-02");
    expect(parseDay("03/11", today)).toBe("2026-11-03");
    expect(parseDay("dia 12", today)).toBe("2026-10-12");
    expect(parseDay("dia 28", today)).toBe("2026-09-28");
    expect(parseDay("oi", today)).toBeNull();
  });
  it("horas em vários jeitos", () => {
    expect(parseTime("às 14h")).toBe("14:00");
    expect(parseTime("as 15h30")).toBe("15:30");
    expect(parseTime("09:15")).toBe("09:15");
    expect(parseTime("as 9")).toBe("09:00");
    expect(parseTime("sem hora")).toBeNull();
  });
});

describe("Peça para a Naya: o que foi pedido", () => {
  it("entende os pedidos mais comuns", () => {
    expect(parseIntent("Agenda de amanhã", today)).toEqual({ kind: "agenda", day: "2026-09-26" });
    expect(parseIntent("quem está livre amanhã às 14h?", today)).toEqual({ kind: "livres", day: "2026-09-26", time: "14:00" });
    expect(parseIntent("quem está esperando resposta?", today).kind).toBe("espera");
    expect(parseIntent("quem faltou essa semana", today).kind).toBe("faltas");
    expect(parseIntent("aniversariantes", today).kind).toBe("aniversarios");
    expect(parseIntent("resumo do mês", today)).toEqual({ kind: "resumo", period: "30d" });
    expect(parseIntent("gerar relatório de marketing", today)).toEqual({ kind: "relatorio", model: "marketing" });
    expect(parseIntent("abrir satisfação", today)).toEqual({ kind: "abrir", target: "nps" });
    expect(parseIntent("agende a Carla terça às 15h com a Ana", today)).toMatchObject({ kind: "agendar", day: "2026-09-29", time: "15:00" });
    expect(parseIntent("desmarcar a Carla amanhã", today)).toMatchObject({ kind: "desmarcar", day: "2026-09-26" });
    expect(parseIntent("vocês atendem sábado?", today).kind).toBe("pergunta");
  });
});

describe("nome do contato no pedido", () => {
  it("acha o nome entre o verbo e a data, a hora ou o profissional", () => {
    expect(contactName("agende a Carla Souza terça às 15h com a Ana")).toBe("carla souza");
    expect(contactName("marque o João amanhã 10h")).toBe("joao");
    expect(contactName("desmarcar a Carla")).toBe("carla");
    expect(contactName("resumo da semana")).toBeNull();
  });
});
