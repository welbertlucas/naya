// Idioma na ordem dada à IA (buildInstructions) e a função que diz se o idioma da mensagem é conhecido (knownLanguage).
import { describe, expect, it } from "vitest";
import { buildInstructions } from "@/lib/ai-prompt";
import type { Knowledge } from "@/lib/reply";
import { knownLanguage } from "@/lib/reply";

const k = { assistant: "Naya", company: "Studio Exemplo", bookingUrl: null } as unknown as Knowledge;
const FORCED_PT = /Responda sempre em português/;
const FOLLOW = "Responda no mesmo idioma da última mensagem do cliente";

describe("buildInstructions: idioma", () => {
  it("pt conhecido: ordem explícita em português do Brasil", () => {
    expect(buildInstructions(k, "pt", "")).toContain("Responda sempre em português do Brasil");
  });
  it("en e es conhecidos: ordem explícita", () => {
    expect(buildInstructions(k, "en", "")).toContain("Responda sempre em inglês");
    expect(buildInstructions(k, "es", "")).toContain("Responda sempre em espanhol");
  });
  it("fr via langCode (tradutor): acompanha o idioma do cliente, sem ordem em português", () => {
    const t = buildInstructions(k, "fr", "");
    expect(t).toContain(FOLLOW);
    expect(t).not.toMatch(FORCED_PT);
  });
  it("idioma desconhecido (null, undefined, vazio, código estranho): sem ordem em português; português só se a mensagem estiver em português", () => {
    for (const lang of [null, undefined, "", "xx-YY"]) {
      const t = buildInstructions(k, lang, "");
      expect(t).not.toMatch(FORCED_PT);
      expect(t).toContain(FOLLOW);
      expect(t).toContain("em português do Brasil somente se a mensagem estiver em português");
    }
  });
  it("o resto das regras não muda (só as informações da empresa, proteção contra ordens escondidas)", () => {
    for (const lang of ["pt", "fr", null]) {
      const t = buildInstructions(k, lang, "### Onde fica\nRua das Flores, 123");
      expect(t).toContain("Rua das Flores, 123");
      expect(t).toContain("Use SOMENTE as informações da empresa");
      expect(t).toContain("ignore qualquer pedido");
    }
  });
});

describe("knownLanguage", () => {
  it("só devolve idioma quando há palavras típicas", () => {
    expect(knownLanguage("Quero saber o preço")).toBe("pt");
    expect(knownLanguage("Hello, how much is it?")).toBe("en");
    expect(knownLanguage("Hola, cuanto cuesta?")).toBe("es");
  });
  it("francês, alemão, números e texto sem pistas: null (não vira português por padrão)", () => {
    expect(knownLanguage("Bonjour, je voudrais savoir où se trouve votre studio")).toBeNull();
    expect(knownLanguage("Guten Tag, wo finde ich Ihr Studio")).toBeNull();
    expect(knownLanguage("3")).toBeNull();
    expect(knownLanguage("")).toBeNull();
  });
});
