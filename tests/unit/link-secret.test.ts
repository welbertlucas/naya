// Chave dos links assinados (arte, descadastro de e-mail, verificação do webhook da Meta): NAYA_LINK_SECRET opcional,
// com fallback para NAYA_SECRET, e links antigos (assinados só com a NAYA_SECRET) continuam abrindo na transição.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { artPublicUrl, validArtSignature } from "@/lib/art-sign";
import { unsubscribeOneClickUrl, unsubscribeUrl, validUnsubscribeToken } from "@/lib/email-unsubscribe";
import { whatsappVerifyToken, whatsappVerifyTokens } from "@/lib/channels/whatsapp";
import { linkSigningSecret, linkVerifySecrets, signLink, validLinkToken } from "@/lib/link-secret";
import { emailServiceProblem } from "@/lib/email-marketing";

const SAVED = { s: process.env.NAYA_SECRET, l: process.env.NAYA_LINK_SECRET };
const CONTACT = "11111111-2222-3333-4444-555555555555";
const ART = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
// Como o código antigo assinava: HMAC direto com a NAYA_SECRET.
const legacy = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("base64url").slice(0, 32);
const tokenOf = (url: string) => new URL(url).searchParams.get("t");

beforeEach(() => { process.env.NAYA_SECRET = "segredo-naya-antigo"; delete process.env.NAYA_LINK_SECRET; });
afterEach(() => {
  if (SAVED.s === undefined) delete process.env.NAYA_SECRET; else process.env.NAYA_SECRET = SAVED.s;
  if (SAVED.l === undefined) delete process.env.NAYA_LINK_SECRET; else process.env.NAYA_LINK_SECRET = SAVED.l;
});

describe("Chave dos links: fallback", () => {
  it("sem NAYA_LINK_SECRET assina e verifica com a NAYA_SECRET, idêntico ao formato antigo", () => {
    expect(linkSigningSecret()).toBe("segredo-naya-antigo");
    expect(signLink(`arte:${ART}:feed`)).toBe(legacy("segredo-naya-antigo", `arte:${ART}:feed`));
    expect(tokenOf(artPublicUrl(ART, "feed"))).toBe(legacy("segredo-naya-antigo", `arte:${ART}:feed`));
    expect(tokenOf(unsubscribeUrl(CONTACT))).toBe(legacy("segredo-naya-antigo", `descadastro-email:${CONTACT}`));
  });
  it("NAYA_LINK_SECRET vazia vale como ausente", () => {
    process.env.NAYA_LINK_SECRET = "";
    expect(linkSigningSecret()).toBe("segredo-naya-antigo");
    expect(linkVerifySecrets()).toEqual(["segredo-naya-antigo"]);
  });
  it("nenhuma das duas: nada é válido e o e-mail marketing fica desligado", () => {
    delete process.env.NAYA_SECRET;
    expect(linkSigningSecret()).toBeNull();
    expect(validLinkToken("x", signLink("x"))).toBe(false); // não vale nem a chave vazia
    expect(validArtSignature(ART, "feed", tokenOf(artPublicUrl(ART, "feed")))).toBe(false);
    expect(validUnsubscribeToken(CONTACT, tokenOf(unsubscribeUrl(CONTACT)))).toBe(false);
    expect(whatsappVerifyToken()).toBeNull();
    expect(whatsappVerifyTokens()).toEqual([]);
    expect(emailServiceProblem()).not.toBeNull();
  });
});

describe("Chave dos links: com NAYA_LINK_SECRET", () => {
  beforeEach(() => { process.env.NAYA_LINK_SECRET = "chave-de-link-nova"; });

  it("links novos são assinados com a NAYA_LINK_SECRET e abrem", () => {
    const art = tokenOf(artPublicUrl(ART, "story"));
    expect(art).toBe(legacy("chave-de-link-nova", `arte:${ART}:story`));
    expect(validArtSignature(ART, "story", art)).toBe(true);
    const u = tokenOf(unsubscribeUrl(CONTACT));
    expect(validUnsubscribeToken(CONTACT, u)).toBe(true);
    expect(tokenOf(unsubscribeOneClickUrl(CONTACT))).toBe(u);
  });
  it("links antigos (assinados só com a NAYA_SECRET) continuam abrindo", () => {
    expect(validArtSignature(ART, "feed", legacy("segredo-naya-antigo", `arte:${ART}:feed`))).toBe(true);
    expect(validUnsubscribeToken(CONTACT, legacy("segredo-naya-antigo", `descadastro-email:${CONTACT}`))).toBe(true);
  });
  it("a rotação da NAYA_SECRET não derruba os links se a NAYA_LINK_SECRET guarda o valor antigo", () => {
    const issuedBefore = legacy("segredo-naya-antigo", `descadastro-email:${CONTACT}`); // e-mail já enviado, assinado com a NAYA_SECRET de antes
    process.env.NAYA_LINK_SECRET = "segredo-naya-antigo";
    process.env.NAYA_SECRET = "segredo-naya-rotacionado";
    expect(validUnsubscribeToken(CONTACT, issuedBefore)).toBe(true);
    expect(tokenOf(unsubscribeUrl(CONTACT))).toBe(issuedBefore); // e os novos continuam iguais, assinados com a chave de link
  });
  it("token errado, de outro contato, de outro formato ou vazio é recusado", () => {
    const t = tokenOf(artPublicUrl(ART, "feed"));
    expect(validArtSignature(ART, "story", t)).toBe(false);
    expect(validArtSignature(ART, "feed", "x".repeat(32))).toBe(false);
    expect(validArtSignature(ART, "feed", null)).toBe(false);
    expect(validUnsubscribeToken("22222222-2222-3333-4444-555555555555", tokenOf(unsubscribeUrl(CONTACT)))).toBe(false);
    expect(validUnsubscribeToken("nao-e-uuid", legacy("chave-de-link-nova", "descadastro-email:nao-e-uuid"))).toBe(false);
    expect(validUnsubscribeToken(CONTACT, "")).toBe(false);
  });
});

describe("Senha de verificação do webhook da WhatsApp", () => {
  const derive = (raw: string) => createHmac("sha256", raw).update("naya-whatsapp-webhook").digest("hex").slice(0, 32);
  it("sem NAYA_LINK_SECRET é a mesma de sempre", () => {
    expect(whatsappVerifyToken()).toBe(derive("segredo-naya-antigo"));
    expect(whatsappVerifyTokens()).toEqual([derive("segredo-naya-antigo")]);
  });
  it("com NAYA_LINK_SECRET, a tela mostra a nova e o webhook aceita a nova e a antiga", () => {
    process.env.NAYA_LINK_SECRET = "chave-de-link-nova";
    expect(whatsappVerifyToken()).toBe(derive("chave-de-link-nova"));
    expect(whatsappVerifyTokens()).toEqual([derive("chave-de-link-nova"), derive("segredo-naya-antigo")]);
  });
});

// Transição passo a passo: antes (só NAYA_SECRET) -> NAYA_LINK_SECRET = valor antigo e NAYA_SECRET nova -> chave de link realmente nova.
describe("Transição das chaves dos links, por etapa", () => {
  const OLD = "chave-antiga-da-naya", NEW = "chave-nova-da-naya", LINK_NEW = "chave-de-link-independente";
  const derive = (raw: string) => createHmac("sha256", raw).update("naya-whatsapp-webhook").digest("hex").slice(0, 32);
  it("as três etapas", () => {
    // Etapa 0: como é hoje. Só NAYA_SECRET.
    process.env.NAYA_SECRET = OLD; delete process.env.NAYA_LINK_SECRET;
    const artOld = tokenOf(artPublicUrl(ART, "feed")), unsubOld = tokenOf(unsubscribeUrl(CONTACT)), waOld = whatsappVerifyToken();
    expect(artOld).toBe(legacy(OLD, `arte:${ART}:feed`));
    expect(waOld).toBe(derive(OLD));

    // Etapa 1: NAYA_LINK_SECRET recebe o valor antigo e só então a NAYA_SECRET vira outra.
    process.env.NAYA_LINK_SECRET = OLD; process.env.NAYA_SECRET = NEW;
    expect(validArtSignature(ART, "feed", artOld)).toBe(true); // link emitido antes continua válido
    expect(validUnsubscribeToken(CONTACT, unsubOld)).toBe(true);
    expect(whatsappVerifyTokens()).toContain(waOld); // cadastro da Meta continua aceito
    expect(tokenOf(artPublicUrl(ART, "feed"))).toBe(artOld); // novas assinaturas usam a chave de link (a antiga), não a NAYA_SECRET nova
    expect(tokenOf(unsubscribeUrl(CONTACT))).toBe(unsubOld);
    expect(whatsappVerifyToken()).toBe(waOld);
    expect(tokenOf(artPublicUrl(ART, "feed"))).not.toBe(legacy(NEW, `arte:${ART}:feed`));

    // Etapa 2: chave de link independente. Novas assinaturas usam ela; o que foi emitido com a antiga só vale enquanto a NAYA_SECRET for a antiga.
    process.env.NAYA_LINK_SECRET = LINK_NEW;
    expect(tokenOf(artPublicUrl(ART, "feed"))).toBe(legacy(LINK_NEW, `arte:${ART}:feed`));
    expect(whatsappVerifyToken()).toBe(derive(LINK_NEW));
    expect(validArtSignature(ART, "feed", tokenOf(artPublicUrl(ART, "feed")))).toBe(true);
    expect(validArtSignature(ART, "feed", artOld)).toBe(false); // a antiga já não é aceita: é a decisão de "quando soltar a chave antiga"
    process.env.NAYA_SECRET = OLD; // ...e voltaria a valer se a NAYA_SECRET fosse a antiga (fallback)
    expect(validArtSignature(ART, "feed", artOld)).toBe(true);
  });
});
