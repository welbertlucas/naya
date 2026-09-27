import { describe, expect, it } from "vitest";
import { decrypt, encrypt, maskSecret } from "@/lib/secrets";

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
});
