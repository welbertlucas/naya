import { describe, expect, it } from "vitest";
import {
  emailFrom, hasRealName, incompleteLead, interestsIn, interestTag, leadSettings, looksLikeName, nameFrom, needsLeadFor, phoneFrom, readAsk, refusesEmail, refusesPhone, withTags,
} from "@/lib/lead-rules";

describe("Nome dito na conversa", () => {
  it("reconhece a apresentação em qualquer momento", () => {
    expect(nameFrom("meu nome é carla", false)).toBe("Carla");
    expect(nameFrom("Oi, me chamo Carla Souza e quero agendar", false)).toBe("Carla Souza");
    expect(nameFrom("aqui é a Ju, tudo bem?", false)).toBe("Ju");
    expect(nameFrom("pode me chamar de ana maria", false)).toBe("Ana Maria");
    expect(nameFrom("my name is John", false)).toBe("John");
  });
  it("o nome sozinho só vale quando a Naya perguntou", () => {
    expect(nameFrom("carla", true)).toBe("Carla");
    expect(nameFrom("Maria da Silva", true)).toBe("Maria da Silva");
    expect(nameFrom("sou a Carla", true)).toBe("Carla");
    expect(nameFrom("Carla, quanto custa a limpeza?", true)).toBe("Carla");
    expect(nameFrom("carla", false)).toBeNull();
  });
  it("resposta que não é nome não vira nome", () => {
    for (const t of ["sim", "não", "quanto custa?", "prefiro não", "ok", "quero agendar", "bom dia", "123", "Carla?"]) expect(nameFrom(t, true)).toBeNull();
    expect(nameFrom("vocês abrem sábado", true)).toBeNull();
  });
  it("placeholder do site não conta como nome", () => {
    expect(hasRealName("Visitante do site")).toBe(false);
    expect(hasRealName(null)).toBe(false);
    expect(hasRealName("Carla")).toBe(true);
  });
  it("nome de perfil com emoji, frase ou expressão religiosa/motivacional não conta como nome", () => {
    expect(looksLikeName("🙏✝️")).toBe(false);
    expect(looksLikeName("João 🙏")).toBe(false);
    expect(looksLikeName("Filha de Deus")).toBe(false);
    expect(looksLikeName("Abençoada")).toBe(false);
    expect(looksLikeName("Jesus é o caminho, a verdade e a vida")).toBe(false);
    expect(looksLikeName("🔥🔥🔥")).toBe(false);
    expect(hasRealName("Filha de Deus 🙏")).toBe(false);
    expect(hasRealName("Maria Clara")).toBe(true);
    expect(hasRealName("José")).toBe(true);
  });
});

describe("Telefone e e-mail ditos na conversa", () => {
  it("acha e padroniza o WhatsApp", () => {
    expect(phoneFrom("meu zap é (11) 98765-4321")).toBe("5511987654321");
    expect(phoneFrom("11987654321")).toBe("5511987654321");
    expect(phoneFrom("+55 48 99123 4567 obrigada")).toBe("5548991234567");
    expect(phoneFrom("quero 2 sessões")).toBeNull();
    expect(phoneFrom("123")).toBeNull();
  });
  it("acha o e-mail", () => {
    expect(emailFrom("é carla@exemplo.com.br.")).toBe("carla@exemplo.com.br");
    expect(emailFrom("não tenho")).toBeNull();
  });
  it("entende quando o cliente não quer passar o número", () => {
    expect(refusesPhone("não")).toBe(true);
    expect(refusesPhone("prefiro não passar")).toBe(true);
    expect(refusesPhone("não quero passar meu número")).toBe(true);
    expect(refusesPhone("11 98765-4321")).toBe(false);
    expect(refusesPhone("não sei o horário")).toBe(false);
  });
  it("entende quando o cliente não quer passar o e-mail", () => {
    expect(refusesEmail("não")).toBe(true);
    expect(refusesEmail("prefiro não passar")).toBe(true);
    expect(refusesEmail("sem e-mail")).toBe(true);
    expect(refusesEmail("não tenho e-mail")).toBe(true);
    expect(refusesEmail("carla@exemplo.com")).toBe(false);
  });
});

describe("Quando pedir", () => {
  it("padrão: nome a partir da 2ª mensagem, telefone antes de agendar e e-mail pedido (sem travar nada)", () => {
    expect(leadSettings(null)).toEqual({ nameAt: "segunda", phoneAt: "agendar", emailEnabled: true, emailRequired: false });
    expect(leadSettings({ lead_name_at: "primeira", lead_phone_at: "sempre", lead_email_enabled: false, lead_email_required: true }))
      .toEqual({ nameAt: "primeira", phoneAt: "sempre", emailEnabled: false, emailRequired: true });
    expect(leadSettings({ lead_name_at: "x", lead_phone_at: null })).toEqual({ nameAt: "segunda", phoneAt: "agendar", emailEnabled: true, emailRequired: false });
  });
  it("agendar e pedir uma pessoa exigem nome e telefone; passagem por falta de resposta não", () => {
    expect(needsLeadFor({ source: "Agenda" })).toBe("agendar");
    expect(needsLeadFor({ handoff: true })).toBe("equipe");
    expect(needsLeadFor({ handoff: true, unanswered: true })).toBeNull();
    expect(needsLeadFor({ source: "Catálogo de serviços" })).toBeNull();
  });
  it("lê o pedido guardado na resposta anterior", () => {
    expect(readAsk({ ask: "nome", pending: "quanto custa?" })).toEqual({ ask: "nome", pending: "quanto custa?" });
    expect(readAsk({ layer: "menu" })).toBeNull();
    expect(readAsk(null)).toBeNull();
  });
});

describe("Etiqueta de interesse e cadastro incompleto", () => {
  const services = ["Limpeza de pele", "Avaliação de pele", "Drenagem linfática", "Massagem relaxante"];
  it("etiqueta o serviço citado", () => {
    expect(interestsIn("quanto custa a limpeza de pele?", services)).toEqual(["Limpeza de pele"]);
    expect(interestsIn("vocês fazem drenagem?", services)).toEqual(["Drenagem linfática"]);
    expect(interestsIn("tratamento para pele", services)).toEqual([]);
    expect(interestsIn("oi, tudo bem?", services)).toEqual([]);
  });
  it("etiqueta no formato do painel e sem repetir", () => {
    expect(interestTag("Drenagem Linfática")).toBe("interesse: drenagem linfática");
    expect(interestTag("Um serviço com nome muito comprido demais").length).toBeLessThanOrEqual(30);
    expect(withTags(["vip"], ["interesse: x"])).toEqual(["vip", "interesse: x"]);
    expect(withTags(["interesse: x"], ["interesse: x"])).toBeNull();
  });
  it("sem nome ou sem WhatsApp = cadastro incompleto", () => {
    expect(incompleteLead({ name: "Visitante do site", phone: "5511987654321" })).toBe(true);
    expect(incompleteLead({ name: "Carla", phone: null })).toBe(true);
    expect(incompleteLead({ name: "Carla", phone: "5511987654321" })).toBe(false);
  });
});
