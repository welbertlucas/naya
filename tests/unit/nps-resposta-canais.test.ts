// Opções de resposta ao NPS: cada canal tem a sua regra (janela de 24h do WhatsApp, conversa existente, telefone).
import { describe, expect, it } from "vitest";
import { replyOptions } from "@/lib/nps";

const now = new Date("2026-10-02T12:00:00Z");
const base = { convKind: null, convConnected: false, lastInboundAt: null, phone: "(11) 98765-4321", optOut: false, now };

describe("replyOptions", () => {
  it("WhatsApp dentro de 24h: envio direto; sem botão manual (não precisa)", () => {
    const r = replyOptions({ ...base, convKind: "whatsapp", convConnected: true, lastInboundAt: "2026-10-01T20:00:00Z" });
    expect(r.direct).toEqual({ kind: "whatsapp", viaWhatsapp: true });
    expect(r.whatsappManual).toBeNull();
    expect(r.note).toBeNull();
  });
  it("WhatsApp fora de 24h: sem envio direto, explica o motivo e oferece o WhatsApp do aparelho", () => {
    const r = replyOptions({ ...base, convKind: "whatsapp", convConnected: true, lastInboundAt: "2026-09-30T10:00:00Z" });
    expect(r.direct).toBeNull();
    expect(r.note).toMatch(/24h/);
    expect(r.whatsappManual).toEqual({ number: "5511987654321" });
  });
  it("sem conversa mas com telefone: só WhatsApp manual e e-mail", () => {
    const r = replyOptions(base);
    expect(r.direct).toBeNull();
    expect(r.whatsappManual?.number).toBe("5511987654321");
    expect(r.email).toBe(true);
  });
  it("Telegram/site: envio direto, sem janela de 24h; ainda dá para abrir o WhatsApp se há telefone", () => {
    const r = replyOptions({ ...base, convKind: "telegram", convConnected: true });
    expect(r.direct).toEqual({ kind: "telegram", viaWhatsapp: false });
    expect(r.whatsappManual).not.toBeNull();
  });
  it("canal desconectado ou contato que pediu para sair: sem envio direto nem WhatsApp", () => {
    expect(replyOptions({ ...base, convKind: "telegram", convConnected: false }).direct).toBeNull();
    const out = replyOptions({ ...base, convKind: "whatsapp", convConnected: true, lastInboundAt: "2026-10-02T11:00:00Z", optOut: true });
    expect(out.direct).toBeNull();
    expect(out.whatsappManual).toBeNull();
  });
  it("sem telefone válido: nada de WhatsApp manual", () => {
    expect(replyOptions({ ...base, phone: "123" }).whatsappManual).toBeNull();
    expect(replyOptions({ ...base, phone: null }).whatsappManual).toBeNull();
  });
});
