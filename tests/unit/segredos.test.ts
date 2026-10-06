import { describe, expect, it } from "vitest";
import { createCipheriv, randomBytes } from "node:crypto";
import { decrypt, encrypt, maskSecret, UNREADABLE_SECRET } from "@/lib/secrets";

describe("Segredos criptografados", () => {
  it("guarda e recupera o valor; o texto guardado não contém o original", () => {
    const sealed = encrypt("123456:AAH-token-do-telegram");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("AAH-token");
    expect(decrypt(sealed)).toBe("123456:AAH-token-do-telegram");
  });
  it("cada vez gera um texto diferente", () => {
    expect(encrypt("x")).not.toBe(encrypt("x"));
  });
  it("texto adulterado é recusado", () => {
    const parts = encrypt("segredo").split(".");
    parts[3] = Buffer.from("outra coisa").toString("base64");
    expect(() => decrypt(parts.join("."))).toThrow();
  });
  it("mostra só o fim da chave", () => {
    expect(maskSecret(encrypt("sk-ant-abcdef1234"))).toBe("•••• 1234");
    expect(maskSecret(null)).toBeNull();
  });
  it("chave que este ambiente não consegue abrir não derruba a tela", () => {
    // Cifrada com outra NAYA_SECRET (a tag não confere com a chave deste ambiente).
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", randomBytes(32), iv);
    const data = Buffer.concat([c.update("sk-outra-chave-9999", "utf8"), c.final()]);
    const other = ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(".");
    expect(() => decrypt(other)).toThrow(); // o mecanismo continua recusando
    expect(() => maskSecret(other)).not.toThrow();
    expect(maskSecret(other)).toBe(UNREADABLE_SECRET);
    expect(maskSecret(other)).not.toContain("9999");
  });
  it("chave normal continua com a máscara de sempre, e a falta de NAYA_SECRET continua sendo erro", () => {
    const sealed = encrypt("sk-ant-abcdef1234");
    expect(maskSecret(sealed)).toBe("•••• 1234");
    const old = process.env.NAYA_SECRET;
    delete process.env.NAYA_SECRET;
    try { expect(() => maskSecret(sealed)).toThrow("NAYA_SECRET não configurado"); } finally { process.env.NAYA_SECRET = old; }
  });
});
