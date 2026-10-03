import { describe, expect, it } from "vitest";
import { redirectFor, testModeFromEnv } from "@/lib/test-mode";

describe("modo teste", () => {
  it("desligado sem TEST_MODE_EMAIL: nada muda", () => {
    expect(testModeFromEnv({})).toBeNull();
    expect(testModeFromEnv({ TEST_MODE_EMAIL: "  " })).toBeNull();
    expect(redirectFor(null, "email", "ana@x.com")).toBeNull();
  });
  const mode = testModeFromEnv({ TEST_MODE_EMAIL: "eu@x.com", TEST_MODE_TELEGRAM_CHAT: "123" })!;
  it("e-mail e Telegram vão para o destino de teste, com o contato no aviso", () => {
    expect(redirectFor(mode, "email", "ana@x.com", "Ana")).toEqual({ ok: true, to: "eu@x.com", tag: "[teste → Ana]" });
    expect(redirectFor(mode, "telegram", "999", null)).toEqual({ ok: true, to: "123", tag: "[teste → 999]" });
  });
  it("canal sem destino de teste é bloqueado, nunca vai ao original", () => {
    for (const ch of ["whatsapp", "instagram", "site"]) {
      const r = redirectFor(mode, ch, "alguem");
      expect(r?.ok).toBe(false);
    }
  });
});
