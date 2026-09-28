import { describe, expect, it } from "vitest";
import { conversationLang, languageName } from "@/lib/conversation-lang";

describe("idioma da conversa (para a equipe)", () => {
  it("usa o idioma que a Naya já respondeu", () => {
    expect(conversationLang([{ direction: "in", body: "Où êtes-vous ?" }, { direction: "out", body: "…", payload: { lang_code: "fr" } }])).toBe("fr");
    expect(conversationLang([{ direction: "out", body: "…", payload: { language: "es" } }])).toBe("es");
  });
  it("sem resposta da Naya: pela última mensagem do cliente", () => {
    expect(conversationLang([{ direction: "in", body: "How much is the facial?" }])).toBe("en");
    expect(conversationLang([{ direction: "in", body: "Quanto custa a limpeza de pele?" }])).toBeNull();
    expect(conversationLang([{ direction: "in", body: "Сколько стоит?" }])).toBe("auto");
  });
  it("português não conta como outro idioma; nome do idioma em português", () => {
    expect(conversationLang([{ direction: "out", body: "…", payload: { lang_code: "pt-BR" } }])).toBeNull();
    expect(languageName("es")).toBe("espanhol");
  });
});
