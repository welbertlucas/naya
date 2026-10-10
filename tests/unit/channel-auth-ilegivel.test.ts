// channelAuth: credencial ausente, válida, ilegível (outra chave, adulterada, formato ruim) e NAYA_SECRET ausente.
// Ilegível vira "canal sem credencial" (null) com log só do id do canal; nunca vira credencial válida; falta de NAYA_SECRET segue sendo erro.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCipheriv, randomBytes } from "node:crypto";
vi.mock("server-only", () => ({}));

let row: { value_enc: string } | null = null;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }) }) }) }) }),
}));

import { channelAuth, channelCredential } from "@/lib/core";
import { encrypt } from "@/lib/secrets";

const CH = { id: "canal-1", external_id: "phone-1" };
const SAVED = process.env.NAYA_SECRET;
afterEach(() => { process.env.NAYA_SECRET = SAVED; delete process.env.NAYA_SECRET_PREVIOUS; row = null; vi.restoreAllMocks(); });

const sealWith = (raw: Buffer, plain: string) => {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", raw, iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(".");
};

describe("channelAuth", () => {
  it("sem credencial gravada: null", async () => {
    row = null;
    expect(await channelAuth(CH)).toBeNull();
  });
  it("credencial válida: token e conta do canal", async () => {
    row = { value_enc: encrypt("token-do-canal") };
    expect(await channelAuth(CH)).toEqual({ token: "token-do-canal", account: "phone-1" });
  });
  it("cifrada com outra chave: null, sem exceção, log só com o id do canal", async () => {
    const sealed = sealWith(randomBytes(32), "token-secreto-9999");
    row = { value_enc: sealed };
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await channelAuth(CH)).toBeNull();
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("canal-1");
    expect(logged).not.toContain("token-secreto-9999");
    expect(logged).not.toContain(sealed);
    expect(logged).not.toContain(process.env.NAYA_SECRET!);
  });
  it("cifrada com a chave antiga: abre se ela está em NAYA_SECRET_PREVIOUS, senão null", async () => {
    const old = randomBytes(32);
    row = { value_enc: sealWith(old, "token-antigo") };
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await channelAuth(CH)).toBeNull();
    process.env.NAYA_SECRET_PREVIOUS = old.toString("base64");
    expect(await channelAuth(CH)).toEqual({ token: "token-antigo", account: "phone-1" });
  });
  it("adulterada ou malformada: null, nunca credencial", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const parts = encrypt("token").split(".");
    parts[3] = Buffer.from("outra coisa").toString("base64");
    for (const bad of [parts.join("."), "v1.x", "v2.zz.a.b.c"]) {
      row = { value_enc: bad };
      expect(await channelAuth(CH)).toBeNull();
    }
  });
  it("versão desconhecida: null (como antes)", async () => {
    row = { value_enc: "v9.a.b.c" };
    expect(await channelAuth(CH)).toBeNull();
  });
  it("sem NAYA_SECRET continua sendo erro de configuração, não 'canal sem credencial'", async () => {
    row = { value_enc: encrypt("token") };
    delete process.env.NAYA_SECRET;
    await expect(channelAuth(CH)).rejects.toThrow("NAYA_SECRET não configurado");
  });
});

// Ausente e ilegível NÃO são o mesmo estado (o webhook do WhatsApp pede nova entrega só no segundo).
describe("channelCredential: estados distintos", () => {
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
  it("sem credencial gravada (linha ausente ou vazia): missing", async () => {
    row = null;
    expect(await channelCredential(CH)).toEqual({ status: "missing" });
    row = { value_enc: "" };
    expect(await channelCredential(CH)).toEqual({ status: "missing" });
  });
  it("credencial válida: ok, com o token", async () => {
    row = { value_enc: encrypt("token-do-canal") };
    expect(await channelCredential(CH)).toEqual({ status: "ok", auth: { token: "token-do-canal", account: "phone-1" } });
  });
  it("existe, mas não abre (outra chave, adulterada, malformada, versão desconhecida): unreadable", async () => {
    quiet();
    const tampered = encrypt("token").split("."); tampered[3] = Buffer.from("outra coisa").toString("base64");
    for (const bad of [sealWith(randomBytes(32), "x"), tampered.join("."), "v1.x", "v2.zz.a.b.c", "v9.a.b.c"]) {
      row = { value_enc: bad };
      expect(await channelCredential(CH)).toEqual({ status: "unreadable" });
    }
  });
  it("a chave anterior abre o que era da chave antiga (ok), e sem ela é unreadable", async () => {
    quiet();
    const old = randomBytes(32);
    row = { value_enc: sealWith(old, "token-antigo") };
    expect(await channelCredential(CH)).toEqual({ status: "unreadable" });
    process.env.NAYA_SECRET_PREVIOUS = old.toString("base64");
    expect(await channelCredential(CH)).toEqual({ status: "ok", auth: { token: "token-antigo", account: "phone-1" } });
  });
  it("sem NAYA_SECRET continua sendo erro de configuração, não 'missing' nem 'unreadable'", async () => {
    row = { value_enc: encrypt("token") };
    delete process.env.NAYA_SECRET;
    await expect(channelCredential(CH)).rejects.toThrow("NAYA_SECRET não configurado");
  });
});
