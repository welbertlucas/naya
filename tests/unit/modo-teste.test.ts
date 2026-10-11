import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { directClientIdsFromEnv, isDirectTransactionalClient, redirectFor, resetTestModeLog, testModeFromEnv } from "@/lib/test-mode";

const PROD = { VERCEL_ENV: "production" };

describe("modo teste: produção", () => {
  it("sem nenhuma variável: desligado, nada muda", () => {
    expect(testModeFromEnv({ ...PROD })).toBeNull();
    expect(testModeFromEnv({ ...PROD, TEST_MODE_EMAIL: "  " })).toBeNull();
    expect(redirectFor(null, "email", "ana@x.com")).toBeNull();
  });
  it("só o e-mail liga: o Telegram (canal encerrado) e o WhatsApp ficam sem destino e são bloqueados", () => {
    const m = testModeFromEnv({ ...PROD, TEST_MODE_EMAIL: "eu@x.com" })!;
    expect(redirectFor(m, "email", "ana@x.com", "Ana")).toEqual({ ok: true, to: "eu@x.com", tag: "[teste → Ana]" });
    expect(redirectFor(m, "telegram", "999")?.ok).toBe(false);
    expect(redirectFor(m, "whatsapp", "5511")?.ok).toBe(false);
  });
  it("TEST_MODE_TELEGRAM_CHAT não existe mais: é ignorada e não liga o modo em produção", () => {
    expect(testModeFromEnv({ ...PROD, TEST_MODE_TELEGRAM_CHAT: "123" })).toBeNull();
    const m = testModeFromEnv({ ...PROD, TEST_MODE_EMAIL: "eu@x.com", TEST_MODE_TELEGRAM_CHAT: "123" })!;
    expect(redirectFor(m, "telegram", "999")?.ok).toBe(false); // nem com a variável: canal encerrado nunca recebe destino de teste
  });
  it("só o WhatsApp liga o modo, e o Telegram continua bloqueado", () => {
    const m = testModeFromEnv({ ...PROD, TEST_MODE_WHATSAPP: "5511999" })!;
    expect(redirectFor(m, "whatsapp", "5500")).toEqual({ ok: true, to: "5511999", tag: "[teste → 5500]" });
    expect(redirectFor(m, "telegram", "999")?.ok).toBe(false);
  });
});

describe("modo teste: fora de produção", () => {
  for (const env of [{}, { VERCEL_ENV: "preview" }, { VERCEL_ENV: "development" }]) {
    it(`sempre ligado (VERCEL_ENV=${env.VERCEL_ENV ?? "ausente"}) e sem destino bloqueia todo canal`, () => {
      const m = testModeFromEnv(env)!;
      expect(m).not.toBeNull();
      for (const ch of ["email", "telegram", "whatsapp", "instagram"]) expect(redirectFor(m, ch, "x")?.ok).toBe(false);
    });
  }
  it("cada canal com destino vai ao destino; os sem destino (ex.: Instagram) continuam bloqueados", () => {
    const m = testModeFromEnv({ TEST_MODE_EMAIL: "eu@x.com", TEST_MODE_WHATSAPP: "55" })!;
    expect(redirectFor(m, "email", "a")?.ok).toBe(true);
    expect(redirectFor(m, "whatsapp", "a")?.ok).toBe(true);
    expect(redirectFor(m, "instagram", "a")?.ok).toBe(false);
  });
});

describe("modo teste: log", () => {
  const SECRETS = { TEST_MODE_EMAIL: "segredo-email@x.com", TEST_MODE_WHATSAPP: "5511900001111" };
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { resetTestModeLog(); spy = vi.spyOn(console, "info").mockImplementation(() => {}); });
  afterEach(() => { spy.mockRestore(); vi.unstubAllEnvs(); });

  it("uma linha por processo, só ligado/desligado e ambiente, sem valores nem destinos", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    for (const [k, v] of Object.entries(SECRETS)) vi.stubEnv(k, v);
    testModeFromEnv(); testModeFromEnv(); testModeFromEnv();
    expect(spy).toHaveBeenCalledTimes(1);
    const line = String(spy.mock.calls[0].join(" "));
    expect(line).toBe("modo teste: ligado (ambiente: outro)");
    for (const v of Object.values(SECRETS)) expect(line).not.toContain(v);
  });
  it("produção sem variáveis registra desligado", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    for (const k of Object.keys(SECRETS)) vi.stubEnv(k, "");
    testModeFromEnv();
    expect(spy.mock.calls[0][0]).toBe("modo teste: desligado (ambiente: production)");
  });
  it("avaliar um ambiente passado como argumento não registra nada", () => {
    testModeFromEnv({ ...SECRETS });
    expect(spy).not.toHaveBeenCalled();
  });
});

// Exceção controlada do F12: TEST_MODE_DIRECT_CLIENT_IDS. Fechada por padrão.
describe("TEST_MODE_DIRECT_CLIENT_IDS: leitura e validação (fechada por padrão)", () => {
  const A = "0dd8437c-abfd-42b4-8fd8-e00ee124c088", B = "11111111-1111-4111-8111-111111111111";
  const set = (v?: string) => ({ ...PROD, TEST_MODE_EMAIL: "dono@teste.example", ...(v === undefined ? {} : { TEST_MODE_DIRECT_CLIENT_IDS: v }) });
  it("ausente, vazia ou só espaços: nenhuma empresa liberada", () => {
    for (const v of [undefined, "", "   ", ",", " , ; "]) { expect(directClientIdsFromEnv(set(v)).size, String(v)).toBe(0); expect(isDirectTransactionalClient(A, set(v))).toBe(false); }
  });
  it("itens que não são UUID: nenhuma liberação, e UM item inválido invalida a lista inteira (falha fechada)", () => {
    for (const v of ["abc", "empresa-1", "0dd8437c-abfd-42b4-8fd8", `${A}x`, `${A},lixo`, `lixo ${A}`, "5561999990000", "*", "true"]) {
      expect(directClientIdsFromEnv(set(v)).size, v).toBe(0); expect(isDirectTransactionalClient(A, set(v)), v).toBe(false);
    }
  });
  it("um ou vários UUIDs válidos (vírgula, ponto e vírgula ou espaço; maiúsculas): só esses são liberados", () => {
    expect(isDirectTransactionalClient(A, set(A))).toBe(true);
    expect(isDirectTransactionalClient(B, set(A))).toBe(false);
    expect(isDirectTransactionalClient(A, set(`${A.toUpperCase()}`))).toBe(true);
    for (const v of [`${A},${B}`, `${A};${B}`, `${A} ${B}`, ` ${A} , ${B} `]) { expect(isDirectTransactionalClient(A, set(v))).toBe(true); expect(isDirectTransactionalClient(B, set(v))).toBe(true); }
  });
  it("empresa que não é UUID nunca é liberada, mesmo com a variável válida", () => {
    expect(isDirectTransactionalClient("", set(A))).toBe(false); expect(isDirectTransactionalClient("*", set(A))).toBe(false); expect(isDirectTransactionalClient("empresa-1", set(A))).toBe(false);
  });
  it("a variável não liga nem desliga o modo teste e não cria destino de teste", () => {
    expect(testModeFromEnv({ ...PROD, TEST_MODE_DIRECT_CLIENT_IDS: A })).toBeNull(); // sozinha, não liga o modo teste
    const m = testModeFromEnv({ ...PROD, TEST_MODE_EMAIL: "dono@teste.example", TEST_MODE_DIRECT_CLIENT_IDS: A });
    expect(m).toEqual({ email: "dono@teste.example", whatsapp: null }); // modo teste continua ligado, sem destino de WhatsApp
    expect(redirectFor(m, "whatsapp_gateway", "5511900000001")).toMatchObject({ ok: false });
  });
});

