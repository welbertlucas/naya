import { describe, expect, it } from "vitest";
import { buildMarketingEmail, emailLogoFor } from "@/lib/email-marketing-rules";

const base = { companyName: "Acme", primary: "#112233", body: "Oi", unsubscribeUrl: "https://x/sair" };
describe("logo e rodapé do e-mail de marketing", () => {
  it("rodapé centralizado", () => {
    expect(buildMarketingEmail(base).html).toContain("text-align:center");
  });
  it("fundo escuro: cabeçalho na cor da marca; claro: cabeçalho branco", () => {
    expect(buildMarketingEmail({ ...base, headerTone: "escuro" }).html).toContain("background:#112233;padding:20px");
    expect(buildMarketingEmail({ ...base, headerTone: "claro" }).html).toContain("background:#ffffff;border-bottom");
  });
  it("escolhe a versão do logo pelo fundo", () => {
    const b = { logoUrl: "https://a/principal.png", logoLightUrl: "https://a/escuro.png" };
    expect(emailLogoFor(b, "claro")).toBe(b.logoUrl);
    expect(emailLogoFor(b, "escuro")).toBe(b.logoLightUrl);
    expect(emailLogoFor({ logoUrl: b.logoUrl, logoLightUrl: null }, "escuro")).toBe(b.logoUrl);
  });
});
