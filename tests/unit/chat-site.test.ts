import { describe, expect, it } from "vitest";
import { parseLead, parseSite } from "@/lib/channels/site";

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

describe("Formulário antes do chat do site", () => {
  const visitor = "7d2c1f0e-3b4a-4c5d-8e6f-0a1b2c3d4e5f";
  const ok = { visitor, name: "  Carla   Souza ", phone: "(11) 8765-4321", email: " Carla@Exemplo.com ", consent: true };
  it("nome, WhatsApp (padronizado, com o 9) e e-mail obrigatórios, com permissão", () => {
    expect(parseLead(ok)).toEqual({ ok: true, lead: { visitor, name: "Carla Souza", phone: "5511987654321", email: "carla@exemplo.com" } });
  });
  it("recusa o que falta ou está errado, dizendo o quê", () => {
    expect(parseLead({ ...ok, name: "1" })).toEqual({ ok: false, error: "Escreva o seu nome." });
    expect(parseLead({ ...ok, phone: "12345" })).toMatchObject({ ok: false, error: expect.stringContaining("WhatsApp") });
    expect(parseLead({ ...ok, email: "carla@" })).toEqual({ ok: false, error: "Confira o e-mail." });
    expect(parseLead({ ...ok, consent: false })).toMatchObject({ ok: false, error: expect.stringContaining("permissão") });
    expect(parseLead({ ...ok, visitor: "x" })).toMatchObject({ ok: false });
    expect(parseLead(null)).toMatchObject({ ok: false });
  });
});
