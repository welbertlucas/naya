import { describe, expect, it } from "vitest";
import {
  EMAIL_REQUEST_DEFAULT_TEXT, EMAIL_REQUEST_HANDOFF, EMAIL_REQUEST_MAX_ASKS, EMAIL_REQUEST_MAX_CHARS, emailRequestHandoffSummary, emailFrom, emailRequestTextError, isValidEmail, renderEmailRequest, resolveEmailRequestText,
} from "@/lib/lead-rules";

describe("Pedido de e-mail", () => {
  it("o texto padrão chama pelo nome, pede o e-mail e explica que precisa ser válido", () => {
    expect(emailRequestTextError(EMAIL_REQUEST_DEFAULT_TEXT)).toBeNull();
    const msg = renderEmailRequest(EMAIL_REQUEST_DEFAULT_TEXT, { name: "Loanne Magalhães", company: "Studio" });
    expect(msg).toContain("Olá, Loanne!");
    expect(msg).toMatch(/e-mail válido/);
    expect(msg).toMatch(/Qual é o seu e-mail\?/);
    expect(msg).not.toMatch(/[{}]/);
  });
  it("sem nome conhecido o nome some junto com a vírgula", () => {
    expect(renderEmailRequest(EMAIL_REQUEST_DEFAULT_TEXT, { name: null, company: "Studio" }).startsWith("Olá! 😊")).toBe(true);
    expect(renderEmailRequest("Oi {nome}, aqui é o {empresa}. Seu e-mail?", { name: "Ana Souza", company: "Studio" })).toBe("Oi Ana Souza, aqui é o Studio. Seu e-mail?");
  });
  it("sem personalização vale o padrão", () => {
    for (const v of [null, undefined, "", "   "]) expect(resolveEmailRequestText(v)).toBe(EMAIL_REQUEST_DEFAULT_TEXT);
    expect(resolveEmailRequestText("Oi {primeiro_nome}, qual seu e-mail?")).toBe("Oi {primeiro_nome}, qual seu e-mail?");
  });
  it("recusa texto sem pedir e-mail, variável inexistente, chaves duplas e texto longo", () => {
    expect(emailRequestTextError("")).not.toBeNull();
    expect(emailRequestTextError("Oi, tudo bem?")).toMatch(/e-mail/);
    expect(emailRequestTextError("Oi {apelido}, seu e-mail?")).toMatch(/não existe/);
    expect(emailRequestTextError("Oi {{nome}}, seu e-mail?")).toMatch(/uma chave/);
    expect(emailRequestTextError(`e-mail ${"x".repeat(EMAIL_REQUEST_MAX_CHARS)}`)).toMatch(/máximo/);
  });
  it("só aceita e-mail válido", () => {
    for (const e of ["loanne137@gmail.com", "a.b+c@sub.exemplo.com.br", "x@y.co"]) expect(isValidEmail(e)).toBe(true);
    for (const e of ["loanne@", "@gmail.com", "a..b@gmail.com", ".a@gmail.com", "a@gmail", "a@-x.com", "a@b..com", "a@@b.com"]) expect(isValidEmail(e)).toBe(false);
    expect(emailFrom("Loanne137@gmail.com")).toBe("loanne137@gmail.com");
    expect(emailFrom("meu email é a..b@gmail.com")).toBeNull();
    expect(emailFrom("não tenho e-mail")).toBeNull();
  });
  it("teto de 4 pedidos: depois disso a conversa vai para a equipe com um resumo", () => {
    expect(EMAIL_REQUEST_MAX_ASKS).toBe(4);
    expect(EMAIL_REQUEST_HANDOFF).toMatch(/equipe/);
    const sum = emailRequestHandoffSummary("quanto custa a limpeza?");
    expect(sum).toContain("4 pedidos");
    expect(sum).toContain("quanto custa a limpeza?");
    expect(emailRequestHandoffSummary("  ")).not.toContain("A pergunta dele era");
  });
});
