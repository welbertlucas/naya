import { describe, expect, it } from "vitest";
import { parseSite } from "@/lib/channels/site";

const v = "3b241101-e2bb-4255-8caf-4136c566a962";
const id = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("chat do site: mensagem do visitante vira o formato único", () => {
  it("texto com o código do visitante e o código da mensagem (evita gravar duas vezes)", () => {
    expect(parseSite({ visitor: v, text: "  Quanto custa?  ", id })).toEqual({
      externalId: `${v}:${id}`, from: { id: v, name: "Visitante do site" }, chatId: v, kind: "texto", text: "Quanto custa?",
    });
  });
  it("recusa código inválido, texto vazio e corta textos enormes", () => {
    expect(parseSite({ visitor: "123", text: "oi", id })).toBeNull();
    expect(parseSite({ visitor: v, text: "   ", id })).toBeNull();
    expect(parseSite({ visitor: v, text: "oi", id: "x" })).toBeNull();
    expect(parseSite(null)).toBeNull();
    expect(parseSite({ visitor: v, text: "a".repeat(5000), id })?.text).toHaveLength(1000);
  });
});
