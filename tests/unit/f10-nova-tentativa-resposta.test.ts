import { describe, expect, it, vi } from "vitest";
import { REPLY_RETRY_WAITS_MS, type ReplyResult, sendReplyWithRetry } from "@/lib/reply-send";

const ok: ReplyResult = { ok: true, externalId: "x" };
const transient: ReplyResult = { ok: false, error: "HTTP 503", reason: "transient" };
const seq = (...r: ReplyResult[]) => { const send = vi.fn(async () => r[Math.min(send.mock.calls.length - 1, r.length - 1)]); return send; };
const noWait = vi.fn(async () => undefined);

describe("F10: nova tentativa da resposta da IA em falha temporária", () => {
  it("sai na 2ª tentativa depois de uma falha temporária, esperando 2 s", async () => {
    noWait.mockClear();
    const send = seq(transient, ok);
    expect(await sendReplyWithRetry(send, noWait)).toEqual(ok);
    expect(send).toHaveBeenCalledTimes(2);
    expect(noWait).toHaveBeenCalledWith(REPLY_RETRY_WAITS_MS[0]);
  });
  it("sai na 3ª; e desiste depois de 3 tentativas no total, devolvendo a falha (a equipe assume)", async () => {
    expect(await sendReplyWithRetry(seq(transient, transient, ok), noWait)).toEqual(ok);
    const send = seq(transient, transient, transient, ok);
    const r = await sendReplyWithRetry(send, noWait);
    expect(send).toHaveBeenCalledTimes(3);
    expect(r).toEqual(transient);
  });
  it("nunca repete o que pode ter saído ou não adianta repetir", async () => {
    for (const r of [
      { ok: false, error: "tempo esgotado", reason: "uncertain" }, { ok: false, error: "janela", reason: "window" }, { ok: false, error: "HTTP 400" },
      { ok: false, error: "modo teste", blocked: true }, ok,
    ] as ReplyResult[]) {
      const send = seq(r, ok);
      expect(await sendReplyWithRetry(send, noWait)).toEqual(r);
      expect(send).toHaveBeenCalledTimes(1);
    }
  });
});
