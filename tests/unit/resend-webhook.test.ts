// F20: assinatura Svix e interpretação dos eventos do Resend (bounce permanente e spam suprimem; o resto é ignorado).
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { likeExact, suppressionFromEvent, SVIX_TOLERANCE_SECONDS, verifySvixSignature } from "@/lib/resend-webhook";

const SECRET = `whsec_${Buffer.from("segredo-de-teste-do-resend-0123456789").toString("base64")}`;
const NOW = Date.parse("2026-10-14T12:00:00Z");
const TS = String(Math.floor(NOW / 1000));
const sign = (id: string, ts: string, body: string, secret = SECRET) =>
  `v1,${createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${id}.${ts}.${body}`).digest("base64")}`;
const BODY = JSON.stringify({ type: "email.bounced", data: { to: ["a@b.com"], bounce: { type: "Permanent" } } });
const ok = { id: "msg_1", timestamp: TS, body: BODY, secret: SECRET, nowMs: NOW };

describe("verifySvixSignature", () => {
  it("aceita a assinatura correta", () => {
    expect(verifySvixSignature({ ...ok, signature: sign("msg_1", TS, BODY) })).toBe(true);
  });
  it("aceita quando uma das assinaturas listadas é a correta (rotação de segredo)", () => {
    expect(verifySvixSignature({ ...ok, signature: `v1,AAAA ${sign("msg_1", TS, BODY)}` })).toBe(true);
  });
  it("recusa corpo alterado, id trocado e segredo errado", () => {
    const signature = sign("msg_1", TS, BODY);
    expect(verifySvixSignature({ ...ok, body: BODY.replace("a@b.com", "x@y.com"), signature })).toBe(false);
    expect(verifySvixSignature({ ...ok, id: "msg_2", signature })).toBe(false);
    expect(verifySvixSignature({ ...ok, secret: `whsec_${Buffer.from("outro-segredo").toString("base64")}`, signature })).toBe(false);
  });
  it("recusa cabeçalhos ausentes, versão desconhecida e assinatura malformada", () => {
    const signature = sign("msg_1", TS, BODY);
    expect(verifySvixSignature({ ...ok, id: null, signature })).toBe(false);
    expect(verifySvixSignature({ ...ok, timestamp: null, signature })).toBe(false);
    expect(verifySvixSignature({ ...ok, signature: null })).toBe(false);
    expect(verifySvixSignature({ ...ok, signature: signature.replace("v1,", "v2,") })).toBe(false);
    expect(verifySvixSignature({ ...ok, signature: "v1," })).toBe(false);
    expect(verifySvixSignature({ ...ok, signature: "lixo" })).toBe(false);
    expect(verifySvixSignature({ ...ok, signature, secret: "" })).toBe(false);
  });
  it("recusa evento repetido fora da janela de 5 minutos (e aceita dentro dela)", () => {
    const old = String(Math.floor(NOW / 1000) - SVIX_TOLERANCE_SECONDS - 1);
    expect(verifySvixSignature({ ...ok, timestamp: old, signature: sign("msg_1", old, BODY) })).toBe(false);
    const future = String(Math.floor(NOW / 1000) + SVIX_TOLERANCE_SECONDS + 1);
    expect(verifySvixSignature({ ...ok, timestamp: future, signature: sign("msg_1", future, BODY) })).toBe(false);
    const edge = String(Math.floor(NOW / 1000) - SVIX_TOLERANCE_SECONDS);
    expect(verifySvixSignature({ ...ok, timestamp: edge, signature: sign("msg_1", edge, BODY) })).toBe(true);
    expect(verifySvixSignature({ ...ok, timestamp: "abc", signature: sign("msg_1", "abc", BODY) })).toBe(false);
  });
});

describe("suppressionFromEvent", () => {
  const bounce = (type: unknown, to: unknown = ["Carla@Exemplo.com"]) => ({ type: "email.bounced", data: { to, bounce: { type, subType: "General" } } });

  it("bounce permanente suprime, com o endereço em minúsculas", () => {
    expect(suppressionFromEvent(bounce("Permanent"))).toEqual({ reason: "bounce", emails: ["carla@exemplo.com"] });
  });
  it("bounce temporário, indefinido ou sem tipo é ignorado", () => {
    for (const t of ["Transient", "Temporary", "Undetermined", undefined, 7]) expect(suppressionFromEvent(bounce(t))).toBeNull();
    expect(suppressionFromEvent({ type: "email.bounced", data: { to: ["a@b.com"] } })).toBeNull();
  });
  it("reclamação de spam suprime", () => {
    expect(suppressionFromEvent({ type: "email.complained", data: { to: ["a@b.com", "c@d.com"] } })).toEqual({ reason: "complaint", emails: ["a@b.com", "c@d.com"] });
  });
  it("outros eventos são ignorados", () => {
    for (const type of ["email.sent", "email.delivered", "email.opened", "email.delivery_delayed", "domain.updated"]) {
      expect(suppressionFromEvent({ type, data: { to: ["a@b.com"] } })).toBeNull();
    }
  });
  it("aceita 'Nome <a@b.com>', repete sem duplicar e descarta o que não é endereço", () => {
    expect(suppressionFromEvent(bounce("Permanent", ["Carla <c@x.com>", "c@x.com", "sem-arroba", "", 3, null, "a b@c.com"]))).toEqual({ reason: "bounce", emails: ["c@x.com"] });
  });
  it("entrada inválida não quebra", () => {
    for (const e of [null, undefined, "x", 1, [], {}, { type: "email.bounced" }, { type: "email.complained", data: {} }, { type: "email.complained", data: { to: "a@b.com" } }]) {
      expect(suppressionFromEvent(e)).toBeNull();
    }
  });
});

describe("likeExact", () => {
  it("neutraliza os curingas do ilike", () => {
    expect(likeExact("a_b%c\\d@x.com")).toBe("a\\_b\\%c\\\\d@x.com");
  });
});
