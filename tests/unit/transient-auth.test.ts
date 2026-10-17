import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isFutureJwtError, retryOnceOnFutureJwt, TRANSIENT_AUTH_RETRY_MS } from "@/lib/transient-auth";

describe("401 transitório: JWT no futuro", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("só reconhece o erro de JWT emitido no futuro", () => {
    expect(isFutureJwtError({ message: "JWT issued at future" })).toBe(true);
    expect(isFutureJwtError({ message: "JWT issued at Future!" })).toBe(true);
    for (const m of ["Invalid API key", "JWT expired", "permission denied", ""]) expect(isFutureJwtError({ message: m })).toBe(false);
    expect(isFutureJwtError(null)).toBe(false);
    expect(isFutureJwtError(undefined)).toBe(false);
  });
  it("sucesso na primeira: não espera nem repete", async () => {
    const run = vi.fn(async () => ({ error: null, data: 1 }));
    expect(await retryOnceOnFutureJwt(run)).toEqual({ error: null, data: 1 });
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("transitório seguido de sucesso: repete uma vez depois de 500 ms", async () => {
    const run = vi.fn().mockResolvedValueOnce({ error: { message: "JWT issued at future" } }).mockResolvedValueOnce({ error: null, data: 2 });
    const onRetry = vi.fn();
    const p = retryOnceOnFutureJwt(run, onRetry);
    await vi.advanceTimersByTimeAsync(TRANSIENT_AUTH_RETRY_MS - 1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toEqual({ error: null, data: 2 });
    expect(run).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
  it("persistente: só uma repetição e devolve o erro final", async () => {
    const run = vi.fn(async () => ({ error: { message: "JWT issued at future" } }));
    const p = retryOnceOnFutureJwt(run);
    await vi.advanceTimersByTimeAsync(5000);
    expect((await p).error).toEqual({ message: "JWT issued at future" });
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("erro permanente: nenhuma repetição", async () => {
    const run = vi.fn(async () => ({ error: { message: "Invalid API key" } }));
    expect((await retryOnceOnFutureJwt(run)).error).toEqual({ message: "Invalid API key" });
    expect(run).toHaveBeenCalledTimes(1);
  });
});
