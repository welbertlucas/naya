import { describe, expect, it } from "vitest";
import { keyboardFrame } from "@/lib/keyboard-frame";

describe("keyboardFrame (conversa no celular com o teclado aberto)", () => {
  it("sem teclado não mexe na tela", () => {
    expect(keyboardFrame({ height: 800, offsetTop: 0, scale: 1 }, 800)).toBeNull();
  });

  it("barra do navegador não conta como teclado", () => {
    expect(keyboardFrame({ height: 720, offsetTop: 0, scale: 1 }, 800)).toBeNull();
  });

  it("com teclado, a conversa fica só na parte visível", () => {
    expect(keyboardFrame({ height: 460.4, offsetTop: 210.6, scale: 1 }, 800)).toEqual({ top: 211, height: 460 });
  });

  it("zoom feito com os dedos não é teclado", () => {
    expect(keyboardFrame({ height: 400, offsetTop: 100, scale: 2 }, 800)).toBeNull();
  });
});
