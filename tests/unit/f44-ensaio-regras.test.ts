import { describe, expect, it } from "vitest";
import { ensaioConfig, ensaioDirectDelivery, ensaioInstance, isEnsaioChannel } from "@/lib/f44-ensaio";
import { buildEnsaioChannel } from "@/lib/f44-ensaio-prep";
import { redirectFor, testModeFromEnv } from "@/lib/test-mode";

const TEST = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const SECRET = "segredo-de-teste-com-mais-de-24-caracteres";
const ON = { F44_ENSAIO: "1", VERCEL_ENV: "development", F44_ENSAIO_CLIENT_ID: TEST, F44_ENSAIO_SECRET: SECRET };

describe("ensaio F44: só liga com todas as condições e nunca em produção", () => {
  it("liga com F44_ENSAIO=1, execução local, empresa (uuid) e segredo longo", () => {
    expect(ensaioConfig(ON)).toEqual({ clientId: TEST, secret: SECRET });
    expect(ensaioConfig({ ...ON, VERCEL_ENV: undefined })).not.toBeNull();
    expect(ensaioConfig({ ...ON, VERCEL_ENV: "" })).not.toBeNull();
  });
  it("produção e preview da Vercel: desligado, mesmo com todas as variáveis (só execução local)", () => {
    expect(ensaioConfig({ ...ON, VERCEL_ENV: "production" })).toBeNull();
    expect(ensaioConfig({ ...ON, VERCEL_ENV: "preview" })).toBeNull();
    expect(ensaioConfig({ ...ON, VERCEL_ENV: "qualquer-outro" })).toBeNull();
  });
  it("sem a flag, flag diferente de 1, empresa inválida ou segredo curto: desligado", () => {
    expect(ensaioConfig({ ...ON, F44_ENSAIO: undefined })).toBeNull();
    expect(ensaioConfig({ ...ON, F44_ENSAIO: "true" })).toBeNull();
    expect(ensaioConfig({ ...ON, F44_ENSAIO_CLIENT_ID: "abc" })).toBeNull();
    expect(ensaioConfig({ ...ON, F44_ENSAIO_CLIENT_ID: undefined })).toBeNull();
    expect(ensaioConfig({ ...ON, F44_ENSAIO_SECRET: "curto" })).toBeNull();
  });
  it("canal de ensaio: tipo certo, empresa de teste e marcado em settings", () => {
    const cfg = ensaioConfig(ON)!;
    const ch = { kind: "whatsapp_gateway", client_id: TEST, settings: { f44_ensaio: true, f44_instance: "ensaio1" } };
    expect(isEnsaioChannel(ch, cfg)).toBe(true);
    expect(ensaioInstance(ch)).toBe("ensaio1");
    expect(isEnsaioChannel({ ...ch, client_id: OTHER }, cfg)).toBe(false);
    expect(isEnsaioChannel({ ...ch, kind: "whatsapp" }, cfg)).toBe(false);
    expect(isEnsaioChannel({ ...ch, settings: {} }, cfg)).toBe(false);
    expect(isEnsaioChannel({ ...ch, settings: null }, cfg)).toBe(false);
    expect(ensaioInstance({ kind: "x", settings: { f44_instance: 5 } })).toBeNull();
  });
});

// Banco de mentira: conta as mensagens de entrada da conversa/canal pedidos.
function fakeDb(inbound: number) {
  const filters: Record<string, unknown> = {};
  const q = {
    select: () => q,
    eq: (c: string, v: unknown) => { filters[c] = v; return q; },
    then: (res: (v: unknown) => unknown) => res({ count: inbound }),
  };
  return { db: { from: () => q } as never, filters };
}
const ch = { id: "c1", kind: "whatsapp_gateway", settings: { f44_ensaio: true, f44_instance: "ensaio1" } };

describe("exceção do modo teste (F16) no canal de ensaio", () => {
  it("canal de ensaio da empresa de teste, fora de produção, com mensagem de entrada na conversa: entrega direta", async () => {
    const { db, filters } = fakeDb(2);
    expect(await ensaioDirectDelivery(db, ch, TEST, "conv1", ON)).toBe(true);
    expect(filters).toMatchObject({ client_id: TEST, conversation_id: "conv1", channel_id: "c1", direction: "in" });
  });
  it("contato que nunca escreveu naquele canal: continua em modo teste", async () => {
    expect(await ensaioDirectDelivery(fakeDb(0).db, ch, TEST, "conv1", ON)).toBe(false);
  });
  it("outra empresa, outro tipo de canal, canal sem a marca ou produção: continua em modo teste, sem nem consultar o banco", async () => {
    const { db, filters } = fakeDb(5);
    expect(await ensaioDirectDelivery(db, ch, OTHER, "conv1", ON)).toBe(false);
    expect(await ensaioDirectDelivery(db, { ...ch, kind: "whatsapp" }, TEST, "conv1", ON)).toBe(false);
    expect(await ensaioDirectDelivery(db, { ...ch, kind: "telegram" }, TEST, "conv1", ON)).toBe(false);
    expect(await ensaioDirectDelivery(db, { ...ch, settings: {} }, TEST, "conv1", ON)).toBe(false);
    expect(await ensaioDirectDelivery(db, ch, TEST, "conv1", { ...ON, VERCEL_ENV: "production" })).toBe(false);
    expect(await ensaioDirectDelivery(db, ch, TEST, "conv1", { ...ON, F44_ENSAIO: undefined })).toBe(false);
    expect(filters).toEqual({});
  });
});

describe("modo teste: o canal whatsapp_gateway usa o destino do WhatsApp", () => {
  it("com TEST_MODE_WHATSAPP vai ao destino de teste; sem ele, é bloqueado; o e-mail e o Telegram não mudam", () => {
    const m = testModeFromEnv({ VERCEL_ENV: "production", TEST_MODE_WHATSAPP: "5511999" })!;
    expect(redirectFor(m, "whatsapp_gateway", "5500", "Ana")).toEqual({ ok: true, to: "5511999", tag: "[teste → Ana]" });
    expect(redirectFor(m, "telegram", "1")?.ok).toBe(false);
    const semDestino = testModeFromEnv({ VERCEL_ENV: "production", TEST_MODE_EMAIL: "eu@x.com" })!;
    expect(redirectFor(semDestino, "whatsapp_gateway", "5500")?.ok).toBe(false);
    expect(redirectFor(null, "whatsapp_gateway", "5500")).toBeNull();
  });
});

describe("preparação do canal de ensaio", () => {
  const cfg = ensaioConfig(ON)!;
  const base = { clientId: TEST, baseUrl: "http://127.0.0.1:8080", instance: "ensaio1", token: "token-da-instancia-de-teste-0001" };
  it("monta o canal conectado, marcado como ensaio, e a credencial em JSON", () => {
    const r = buildEnsaioChannel(base, cfg);
    expect(r).toMatchObject({ ok: true, channel: { client_id: TEST, kind: "whatsapp_gateway", external_id: "ensaio-ensaio1", status: "conectado", settings: { f44_ensaio: true, f44_instance: "ensaio1" } } });
    expect(r.ok && JSON.parse(r.credentialJson)).toEqual({ baseUrl: "http://127.0.0.1:8080", instance: "ensaio1", token: base.token });
  });
  it("recusa outra empresa e credencial inválida, sem repetir o token na mensagem", () => {
    const outra = buildEnsaioChannel({ ...base, clientId: OTHER }, cfg);
    expect(outra.ok).toBe(false);
    const ruim = buildEnsaioChannel({ ...base, token: "curto" }, cfg);
    expect(ruim.ok).toBe(false);
    expect(JSON.stringify(ruim)).not.toContain("curto");
  });
});
