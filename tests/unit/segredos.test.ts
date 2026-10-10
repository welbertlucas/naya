import { afterEach, describe, expect, it } from "vitest";
import { createCipheriv, randomBytes } from "node:crypto";
import { decrypt, encrypt, keyId, maskSecret, UNREADABLE_SECRET, UndecryptableSecretError, v2Aad } from "@/lib/secrets";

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

// Leitura de chave anterior e do formato v2 (preparação da rotação da NAYA_SECRET). A escrita continua só em v1.
describe("Segredos: chave anterior e formato v2 (só leitura)", () => {
  const KEY_A = process.env.NAYA_SECRET!;
  const rawB = randomBytes(32);
  const KEY_B = rawB.toString("base64");
  const seal = (raw: Buffer, plain: string, version: "v1" | "v2", kid = keyId(raw), aadKid = kid) => {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", raw, iv);
    if (version === "v2") c.setAAD(v2Aad(aadKid));
    const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    const tail = [iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")];
    return (version === "v2" ? ["v2", kid, ...tail] : ["v1", ...tail]).join(".");
  };
  const rawA = Buffer.from(KEY_A, "base64");
  afterEach(() => { process.env.NAYA_SECRET = KEY_A; delete process.env.NAYA_SECRET_PREVIOUS; });

  it("a escrita continua v1, também com chave anterior configurada", () => {
    process.env.NAYA_SECRET_PREVIOUS = KEY_B;
    expect(encrypt("x").startsWith("v1.")).toBe(true);
  });
  it("v1 cifrado com a chave antiga abre quando ela está em NAYA_SECRET_PREVIOUS; sem ela, é ilegível", () => {
    const old = seal(rawB, "sk-antiga-1234", "v1");
    expect(() => decrypt(old)).toThrow(UndecryptableSecretError);
    process.env.NAYA_SECRET_PREVIOUS = KEY_B;
    expect(decrypt(old)).toBe("sk-antiga-1234");
    expect(decrypt(encrypt("nova"))).toBe("nova"); // o que é gravado agora abre com a atual
  });
  it("v2 abre com a chave de mesmo kid (atual ou anterior)", () => {
    expect(decrypt(seal(rawA, "com-a-atual", "v2"))).toBe("com-a-atual");
    process.env.NAYA_SECRET_PREVIOUS = KEY_B;
    expect(decrypt(seal(rawB, "com-a-anterior", "v2"))).toBe("com-a-anterior");
  });
  it("v2 com kid de chave que o ambiente não tem é ilegível", () => {
    expect(() => decrypt(seal(rawB, "x", "v2"))).toThrow(UndecryptableSecretError);
    expect(maskSecret(seal(rawB, "sk-9999", "v2"))).toBe(UNREADABLE_SECRET);
  });
  it("o kid não prova autenticidade: trocar o kid, ou usar um kid que aponta para a chave errada, não autentica", () => {
    // kid da chave atual, mas cifrado com a outra chave (e a anterior configurada): a tag não confere.
    process.env.NAYA_SECRET_PREVIOUS = KEY_B;
    expect(() => decrypt(seal(rawB, "x", "v2", keyId(rawA)))).toThrow(UndecryptableSecretError);
    // texto legítimo da chave atual com o kid trocado para o da anterior: o kid é autenticado (AAD), então falha.
    const parts = seal(rawA, "x", "v2").split(".");
    parts[1] = keyId(rawB);
    expect(() => decrypt(parts.join("."))).toThrow(UndecryptableSecretError);
    // AAD de outro kid com o kid correto na frente: também falha.
    expect(() => decrypt(seal(rawA, "x", "v2", keyId(rawA), keyId(rawB)))).toThrow(UndecryptableSecretError);
  });
  it("v2 adulterado ou malformado é recusado, nunca devolve texto", () => {
    const parts = seal(rawA, "segredo", "v2").split(".");
    const tampered = [...parts]; tampered[4] = Buffer.from("outra coisa").toString("base64");
    expect(() => decrypt(tampered.join("."))).toThrow(UndecryptableSecretError);
    expect(() => decrypt("v2.zzzz.a.b.c")).toThrow(UndecryptableSecretError);
    expect(() => decrypt("v2.a.b")).toThrow(UndecryptableSecretError);
    expect(() => decrypt("v1.a.b")).toThrow(UndecryptableSecretError);
  });
  it("v2: alterar o iv ou a tag também é recusado, e v2 cifrado SEM o kid como AAD não é aceito", () => {
    const parts = seal(rawA, "segredo", "v2").split(".");
    for (const i of [2, 3]) {
      const t = [...parts];
      const buf = Buffer.from(t[i], "base64"); buf[0] ^= 0xff; t[i] = buf.toString("base64");
      expect(() => decrypt(t.join("."))).toThrow(UndecryptableSecretError);
    }
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", rawA, iv); // sem setAAD
    const data = Buffer.concat([c.update("x", "utf8"), c.final()]);
    expect(() => decrypt(["v2", keyId(rawA), iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join("."))).toThrow(UndecryptableSecretError);
  });
  it("o que a chave anterior escreveria em v2 só abre se o kid (autenticado) for o dela", () => {
    process.env.NAYA_SECRET_PREVIOUS = KEY_B;
    const sealed = seal(rawB, "do-passado", "v2");
    expect(decrypt(sealed)).toBe("do-passado");
    const forged = sealed.split("."); forged[1] = keyId(rawA); // aponta para a chave atual: a tag não confere
    expect(() => decrypt(forged.join("."))).toThrow(UndecryptableSecretError);
  });
  it("versão desconhecida continua devolvendo null; vazio também", () => {
    expect(decrypt("v9.a.b.c")).toBeNull();
    expect(decrypt("")).toBeNull();
    expect(decrypt(null)).toBeNull();
  });
  it("NAYA_SECRET_PREVIOUS inválida é ignorada; NAYA_SECRET ausente continua erro de configuração (não de credencial)", () => {
    process.env.NAYA_SECRET_PREVIOUS = "curta";
    expect(decrypt(encrypt("ok"))).toBe("ok");
    delete process.env.NAYA_SECRET;
    const err = (() => { try { decrypt(seal(rawA, "x", "v1")); } catch (e) { return e; } })();
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(UndecryptableSecretError);
  });
  it("o erro não carrega o texto cifrado nem o segredo", () => {
    const sealed = seal(rawB, "sk-muito-secreta", "v1");
    try { decrypt(sealed); } catch (e) {
      const msg = (e as Error).message;
      expect(msg).not.toContain(sealed);
      expect(msg).not.toContain("sk-muito-secreta");
      expect(msg).not.toContain(KEY_A);
    }
  });
});
