// F05b/F10: como cada falha de envio é classificada (pelo código/status, nunca pelo texto) e quando vale nova tentativa.
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyMetaFailure, whatsapp } from "@/lib/channels/whatsapp";
import { isTransientEmailError } from "@/lib/email";
import { MAX_SEND_ATTEMPTS, retryDelayMinutes } from "@/lib/maquinas-rules";
import { summarizeRuns } from "@/lib/automacoes-board";

const AUTH = { token: "t", account: "123" };
const metaError = (status: number, error?: { code?: number; message?: string }) =>
  vi.fn(async () => new Response(JSON.stringify(error ? { error } : {}), { status, headers: { "content-type": "application/json" } }));
afterEach(() => vi.unstubAllGlobals());

describe("classifyMetaFailure", () => {
  it("131047 e 470 (reengajamento / mais de 24h) = window, qualquer que seja o status HTTP", () => {
    expect(classifyMetaFailure(400, 131047)).toBe("window");
    expect(classifyMetaFailure(200, 131047)).toBe("window");
    expect(classifyMetaFailure(400, 470)).toBe("window");
  });
  it("5xx e 429 = transient", () => {
    for (const s of [500, 502, 503, 504, 429]) expect(classifyMetaFailure(s, undefined)).toBe("transient");
  });
  it("demais erros = definitivos (sem motivo especial)", () => {
    for (const s of [400, 401, 403, 404]) expect(classifyMetaFailure(s, 100)).toBeUndefined();
    expect(classifyMetaFailure(null, undefined)).toBeUndefined();
  });
  it("o código da janela vale mesmo se o texto não o menciona (nada de comparar a string do erro)", () => {
    expect(classifyMetaFailure(400, 131047)).toBe("window");
    expect(classifyMetaFailure(400, 999)).toBeUndefined();
  });
});

describe("WhatsApp (Meta): send devolve o motivo tipado", () => {
  it("131047 → reason window, preservando o texto do erro", async () => {
    vi.stubGlobal("fetch", metaError(400, { code: 131047, message: "Re-engagement message" }));
    expect(await whatsapp.send(AUTH, "5511", { text: "oi" })).toEqual({ ok: false, error: "131047: Re-engagement message", reason: "window" });
  });
  it("500 e 429 → transient", async () => {
    vi.stubGlobal("fetch", metaError(500, { code: 2, message: "Service temporarily unavailable" }));
    expect(await whatsapp.send(AUTH, "5511", { text: "oi" })).toMatchObject({ ok: false, reason: "transient" });
    vi.stubGlobal("fetch", metaError(429, { code: 4, message: "rate" }));
    expect(await whatsapp.send(AUTH, "5511", { text: "oi" })).toMatchObject({ ok: false, reason: "transient" });
  });
  it("tempo esgotado / sem resposta → uncertain (nunca transient: pode ter sido entregue)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("timeout", "TimeoutError"); }));
    expect(await whatsapp.send(AUTH, "5511", { text: "oi" })).toEqual({ ok: false, error: "A Meta não respondeu", reason: "uncertain" });
  });
  it("erro definitivo (400 comum) → sem reason", async () => {
    vi.stubGlobal("fetch", metaError(400, { code: 100, message: "Invalid parameter" }));
    const r = await whatsapp.send(AUTH, "5511", { text: "oi" });
    expect(r).toEqual({ ok: false, error: "100: Invalid parameter" });
  });
  it("sucesso continua igual", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 })));
    expect(await whatsapp.send(AUTH, "5511", { text: "oi" })).toEqual({ ok: true, externalId: "wamid.1" });
  });
});

describe("tentativas", () => {
  it("teto de 3 tentativas no total, com espera crescente", () => {
    expect(MAX_SEND_ATTEMPTS).toBe(3);
    expect(retryDelayMinutes(1)).toBe(5);
    expect(retryDelayMinutes(2)).toBe(15);
    expect(retryDelayMinutes(3)).toBeNull();
    expect(retryDelayMinutes(4)).toBeNull();
  });
});

describe("Resend: erro temporário", () => {
  it("5xx e limite de ritmo (429) são temporários", () => {
    expect(isTransientEmailError({ name: "internal_server_error", statusCode: 500 })).toBe(true);
    expect(isTransientEmailError({ name: "application_error", statusCode: 503 })).toBe(true);
    expect(isTransientEmailError({ name: "rate_limit_exceeded", statusCode: 429 })).toBe(true);
  });
  it("cota diária/mensal esgotada, chave inválida e validação não são temporários", () => {
    expect(isTransientEmailError({ name: "daily_quota_exceeded", statusCode: 429 })).toBe(false);
    expect(isTransientEmailError({ name: "monthly_quota_exceeded", statusCode: 429 })).toBe(false);
    expect(isTransientEmailError({ name: "validation_error", statusCode: 422 })).toBe(false);
    expect(isTransientEmailError({ name: "invalid_api_key", statusCode: 403 })).toBe(false);
    expect(isTransientEmailError({ name: "application_error", statusCode: null })).toBe(false);
  });
});

describe("contador da tela", () => {
  it("fora_da_janela e envio_incerto ficam separados das falhas reais", () => {
    const s = summarizeRuns([
      { status: "enviado", n: 5 }, { status: "falhou", n: 2 }, { status: "fora_da_janela", n: 7 }, { status: "envio_incerto", n: 1 }, { status: "agendado", n: 3 }, { status: "pulado", n: 4 },
    ]);
    expect(s).toMatchObject({ sent: 5, failed: 2, outsideWindow: 7, uncertain: 1, queued: 3, skipped: 4 });
  });
});
