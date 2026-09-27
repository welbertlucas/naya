import { describe, expect, it } from "vitest";
import { QUESTIONS, searchKnowledge } from "@/lib/brain";

const chunks = [
  { title: "Políticas · Cancelamento e remarcação", text: "Cancelamento sem custo com 24h de antecedência." },
  { title: "Agendamento · Formas de pagamento", text: "Pix, cartão em até 3x e débito." },
  { title: "A empresa · Onde fica", text: "Rua das Flores, 123. Estacionamento conveniado." },
];

describe("Cérebro", () => {
  it("acha o trecho pela família da palavra, sem acento e sem palavras genéricas", () => {
    expect(searchKnowledge(chunks, "Posso cancelar amanhã?")[0].title).toContain("Cancelamento");
    expect(searchKnowledge(chunks, "vocês aceitam pix?")[0].title).toContain("pagamento");
    expect(searchKnowledge(chunks, "tem estacionamento?")[0].title).toContain("Onde fica");
    expect(searchKnowledge(chunks, "oi bom dia")).toEqual([]);
  });
  it("as chaves do questionário batem com o cálculo da nota no banco (20 perguntas, pesos iguais aos do Motriz)", () => {
    expect(QUESTIONS.length).toBe(20);
    expect(QUESTIONS.reduce((s, q) => s + (q.weight ?? 1), 0)).toBe(30);
    expect(QUESTIONS.find((q) => q.key === "nunca")?.weight).toBe(3);
  });
});
