import { describe, expect, it } from "vitest";
import { startedByUs } from "@/lib/lead-rules";

describe("conversa aberta por nós", () => {
  it("primeira mensagem de saída (máquina, equipe ou Naya): não pede cadastro", () => {
    expect(startedByUs({ direction: "out" })).toBe(true);
  });
  it("primeira mensagem do contato, ou conversa sem mensagens: pede como antes", () => {
    expect(startedByUs({ direction: "in" })).toBe(false);
    expect(startedByUs(null)).toBe(false);
    expect(startedByUs(undefined)).toBe(false);
  });
});
