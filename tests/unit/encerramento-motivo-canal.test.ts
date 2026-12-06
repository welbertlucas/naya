// Motivo de "fora da janela" com o nome do canal certo (06/12/2026: no Instagram a Naya gravava "no WhatsApp").
import { describe, expect, it } from "vitest";
import { WINDOW_CLOSED_REASON, windowClosedReason } from "@/lib/maquinas-rules";

describe("windowClosedReason", () => {
  it("WhatsApp mantém o texto de sempre", () => {
    expect(windowClosedReason("whatsapp")).toBe(WINDOW_CLOSED_REASON);
  });
  it("Instagram fala do Instagram, nunca do WhatsApp", () => {
    expect(windowClosedReason("instagram")).toContain("Instagram");
    expect(windowClosedReason("instagram")).not.toContain("WhatsApp");
  });
  it("canal desconhecido ou ausente: texto neutro, sem citar WhatsApp", () => {
    for (const k of [null, undefined, "site", "whatsapp_gateway"]) expect(windowClosedReason(k)).not.toContain("WhatsApp");
  });
});
