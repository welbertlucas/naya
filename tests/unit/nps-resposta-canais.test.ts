// Opções de resposta ao NPS: cada canal tem a sua regra (WhatsApp dentro da Naya e janela de 24h; Telegram/site direto).
import { describe, expect, it } from "vitest";
import { replyOptions } from "@/lib/nps";

const now = new Date("2026-10-02T12:00:00Z");
const base = { convKind: null, convConnected: false, lastInboundAt: null, phone: "(11) 98765-4321", optOut: false, whatsappChannelReady: true, now };

describe("replyOptions", () => {
  it("WhatsApp: sempre pela Naya (abre a conversa), nunca envio direto inline; avisa quando a janela de 24h fechou", () => {
    const open = replyOptions({ ...base, convKind: "whatsapp", convConnected: true, lastInboundAt: "2026-10-01T20:00:00Z" });
    expect(open.direct).toBeNull();
    expect(open.whatsapp).toEqual({ windowOpen: true });
    const closed = replyOptions({ ...base, convKind: "whatsapp", convConnected: true, lastInboundAt: "2026-09-30T10:00:00Z" });
    expect(closed.whatsapp).toEqual({ windowOpen: false });
  });
  it("cliente sem conversa mas com telefone: abre/cria a conversa de WhatsApp (janela fechada, com aviso)", () => {
    expect(replyOptions(base).whatsapp).toEqual({ windowOpen: false });
  });
  it("sem WhatsApp conectado na empresa, ou sem telefone válido e sem conversa: sem a opção WhatsApp", () => {
    expect(replyOptions({ ...base, whatsappChannelReady: false }).whatsapp).toBeNull();
    expect(replyOptions({ ...base, phone: "123" }).whatsapp).toBeNull();
    expect(replyOptions({ ...base, phone: null }).whatsapp).toBeNull();
    expect(replyOptions({ ...base, phone: null, convKind: "whatsapp", convConnected: true }).whatsapp).not.toBeNull(); // já tem conversa
  });
  it("Telegram/site: envio direto pela conversa; sem janela de 24h", () => {
    const r = replyOptions({ ...base, convKind: "telegram", convConnected: true });
    expect(r.direct).toEqual({ kind: "telegram" });
    expect(replyOptions({ ...base, convKind: "telegram", convConnected: false }).direct).toBeNull();
  });
  it("quem pediu para sair não recebe nem WhatsApp nem envio direto; e-mail segue como opção da equipe", () => {
    const r = replyOptions({ ...base, convKind: "telegram", convConnected: true, optOut: true });
    expect(r.direct).toBeNull();
    expect(r.whatsapp).toBeNull();
    expect(r.email).toBe(true);
  });
});
