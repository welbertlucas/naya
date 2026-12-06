import { describe, expect, it } from "vitest";
import { aiDidntKnow, aiPromisedTeam } from "@/lib/learning-rules";

describe("aiDidntKnow", () => {
  it.each([
    "Vou confirmar com a equipe e já te respondo por aqui.",
    "Vou confirmar com eles e te respondo em breve por aqui!",
    "Deixa eu verificar com o pessoal e já te retorno.",
    "Vou checar essa informação e te aviso.",
    "I'll check with the team and get back to you.",
    "Voy a confirmar con el equipo y te respondo pronto.",
  ])("não sabia: %s", (t) => expect(aiDidntKnow(t)).toBe(true));
  it.each([
    "O plano mensal custa R$ 150,00.",
    "Funcionamos de segunda a sábado, das 6h às 22h.",
    "Pode vir sim! A avaliação é gratuita.",
  ])("sabia: %s", (t) => expect(aiDidntKnow(t)).toBe(false));
});

describe("aiPromisedTeam", () => {
  it.each(["Vou avisar a equipe, que combina com você.", "A equipe vai entrar em contato com você.", "Vou passar para a equipe."])("%s", (t) => expect(aiPromisedTeam(t)).toBe(true));
  it("resposta normal não conta", () => expect(aiPromisedTeam("Nossa equipe é formada por educadores físicos.")).toBe(false));
});
