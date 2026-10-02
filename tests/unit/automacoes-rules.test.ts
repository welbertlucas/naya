// Regras puras da tela /automacoes: falta_deteccao nunca aceita alteração (nem toggle, nem texto), e a mensagem
// de NPS sempre sai com o {link} (acrescentado no final se faltar) — sem isso, o cliente nunca chegaria na pesquisa.
import { describe, expect, it } from "vitest";
import { automationTextError, automationToggleError, ensureNpsLink, LOCKED_KIND } from "@/lib/automacoes-rules";

describe("automationToggleError", () => {
  it("recusa qualquer tentativa de alterar falta_deteccao", () => {
    expect(automationToggleError("falta_deteccao")).toMatch(/sempre ativa/);
    expect(automationToggleError(LOCKED_KIND)).toMatch(/sempre ativa/);
  });
  it("permite as 4 automações configuráveis", () => {
    for (const kind of ["lembrete", "confirmacao", "encerramento", "nps"]) expect(automationToggleError(kind)).toBeNull();
  });
});

describe("automationTextError", () => {
  it("recusa editar o texto de falta_deteccao, mesmo com texto válido", () => {
    expect(automationTextError("falta_deteccao", "Qualquer coisa")).toMatch(/não manda mensagem/);
  });
  it("recusa texto vazio para qualquer automação configurável", () => {
    expect(automationTextError("lembrete", "")).toMatch(/Escreva o texto/);
    expect(automationTextError("lembrete", "   ")).toMatch(/Escreva o texto/);
  });
  it("NPS sem {link} não é mais recusado: o link é acrescentado ao salvar", () => {
    expect(automationTextError("nps", "Olá, {primeiro_nome}! Avalie nosso atendimento.")).toBeNull();
  });
  it("NPS com {link}: aceita", () => {
    expect(automationTextError("nps", "Olá, {primeiro_nome}! Avalie aqui: {link}")).toBeNull();
  });
  it("lembrete/confirmação/encerramento com texto normal (sem {link}): aceitos, {link} só é exigido pro NPS", () => {
    expect(automationTextError("lembrete", "Oi {primeiro_nome}, lembrete às {hora}.")).toBeNull();
    expect(automationTextError("confirmacao", "Oi {primeiro_nome}, confirma?")).toBeNull();
    expect(automationTextError("encerramento", "Encerrando por enquanto.")).toBeNull();
  });
});

describe("ensureNpsLink", () => {
  it("NPS sem {link}: acrescenta no final e avisa", () => {
    const r = ensureNpsLink("nps", "Olá, {primeiro_nome}! Avalie nosso atendimento.  ");
    expect(r).toEqual({ text: "Olá, {primeiro_nome}! Avalie nosso atendimento.\n\n{link}", added: true });
  });
  it("NPS com {link} em qualquer posição: não mexe", () => {
    expect(ensureNpsLink("nps", "Avalie aqui: {link} obrigado!")).toEqual({ text: "Avalie aqui: {link} obrigado!", added: false });
  });
  it("outras automações nunca recebem o link", () => {
    expect(ensureNpsLink("lembrete", "Oi {primeiro_nome}")).toEqual({ text: "Oi {primeiro_nome}", added: false });
  });
});
