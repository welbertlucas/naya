// F65: o e-mail de acesso para quem já tem login (texto escapado) e a regra de não revelar se um e-mail tem conta: a mensagem de quem convida
// é a mesma nos dois casos (o fluxo completo está coberto em f58-usuarios-dono.test.ts).
import { describe, expect, it } from "vitest";
import { accessGrantedEmail, accessGrantedSubject } from "@/lib/access-granted-email";
import { readFileSync } from "node:fs";

describe("F65: e-mail de novo acesso", () => {
  it("escapa nomes e só põe botão com endereço completo", () => {
    const html = accessGrantedEmail({ clientName: "<b>Academia</b>", who: "Ana & Cia", url: "/login" });
    expect(html).toContain("&lt;b&gt;Academia&lt;/b&gt;");
    expect(html).toContain("Ana &amp; Cia");
    expect(html).not.toContain("<a ");
    expect(accessGrantedEmail({ clientName: "A", who: "B", url: "https://app.test/login" })).toContain('href="https://app.test/login"');
    expect(accessGrantedSubject("Academia X")).toBe("Você ganhou acesso à Academia X na Naya");
  });
  it("o convite não usa mais listUsers nem a mensagem que revelava o login", () => {
    const src = readFileSync("src/app/c/[slug]/configuracoes/usuarios/actions.ts", "utf8") + readFileSync("src/app/c/[slug]/onboarding/actions.ts", "utf8");
    expect(src).not.toContain("listUsers");
    expect(src).not.toContain("já tinha login");
  });
});
