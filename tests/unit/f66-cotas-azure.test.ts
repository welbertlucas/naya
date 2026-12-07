// F66: tetos de voz e tradução (Azure, pagos pela Naya): geral (todas as empresas) e por empresa (20% do geral).
import { describe, expect, it } from "vitest";
import { CLIENT_SHARE, LISTEN_MONTHLY_CAP_MS, SPEECH_MONTHLY_CAP, TRANSLATE_MONTHLY_CAP, clientCap, fitsQuota } from "@/lib/azure-quota-rules";

const zero = { speechChars: 0, listenMs: 0, translationChars: 0 };

describe("F66: tetos de voz e tradução", () => {
  it("tetos gerais abaixo das cotas grátis e por empresa em 20%", () => {
    expect(SPEECH_MONTHLY_CAP).toBeLessThan(500_000);
    expect(TRANSLATE_MONTHLY_CAP).toBeLessThan(2_000_000);
    expect(LISTEN_MONTHLY_CAP_MS).toBeLessThan(5 * 3600 * 1000);
    expect(CLIENT_SHARE).toBe(0.2);
    expect(clientCap("speech")).toBe(90_000);
    expect(clientCap("translation")).toBe(380_000);
    expect(clientCap("listen")).toBe(3_240_000); // 54 minutos
  });
  it("cabe enquanto a empresa e o total estão abaixo dos tetos", () => {
    expect(fitsQuota("speech", { ...zero, speechChars: 100_000 }, { ...zero, speechChars: 10_000 }, 500)).toBe(true);
  });
  it("uma empresa no teto dela para, mesmo com o total folgado", () => {
    expect(fitsQuota("speech", { ...zero, speechChars: 89_900 }, { ...zero, speechChars: 89_900 }, 200)).toBe(false);
    expect(fitsQuota("translation", { ...zero, translationChars: 380_000 }, { ...zero, translationChars: 380_000 }, 1)).toBe(false);
  });
  it("com o total no teto geral, nenhuma empresa passa, mesmo sem ter usado nada", () => {
    expect(fitsQuota("listen", { ...zero, listenMs: LISTEN_MONTHLY_CAP_MS }, zero, 1000)).toBe(false);
  });
  it("cada tipo tem o próprio teto: fala esgotada não trava a tradução", () => {
    const usado = { speechChars: 90_000, listenMs: 0, translationChars: 0 };
    expect(fitsQuota("speech", usado, usado, 1)).toBe(false);
    expect(fitsQuota("translation", usado, usado, 1000)).toBe(true);
  });
});
