import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { validWhatsAppId, validWhatsAppSignature, validWhatsAppToken, whatsapp, parseWhatsApp } from "@/lib/channels/whatsapp";
import { nextDeliveryStatus } from "@/lib/core-rules";

// Formato real dos avisos da Meta (com número fictício): o celular antigo chega sem o 9.
const hook = (phoneNumberId: string, value: object) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "2188574968759610", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "15551868513", phone_number_id: phoneNumberId }, ...value } }] }],
});
const contacts = [{ profile: { name: "Lucas" }, wa_id: "556187654321", user_id: "BR.1", country_code: "BR" }];
const text = (id: string, body: string) => ({ from: "556187654321", from_user_id: "BR.1", id, timestamp: "1790633082", type: "text", text: { body } });

describe("WhatsApp: mensagem que chega vira o formato único", () => {
  it("texto: responde para o número que o WhatsApp informou; o telefone do contato é padronizado com o 9", () => {
    const [batch] = parseWhatsApp(hook("111", { contacts, messages: [text("wamid.A", "Oi")] }));
    expect(batch.phoneNumberId).toBe("111");
    expect(batch.messages).toEqual([{
      externalId: "wamid.A", from: { id: "556187654321", name: "Lucas", phone: "5561987654321" }, chatId: "556187654321", kind: "texto", text: "Oi",
    }]);
  });
  it("áudio, botão e foto são reconhecidos; reação e texto vazio são ignorados", () => {
    const [batch] = parseWhatsApp(hook("111", { contacts, messages: [
      { from: "556187654321", id: "wamid.B", type: "audio", audio: { id: "MEDIA1", mime_type: "audio/ogg; codecs=opus", voice: true } },
      { from: "556187654321", id: "wamid.C", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "1", title: "Agendar" } } },
      { from: "556187654321", id: "wamid.D", type: "image", image: { id: "MEDIA2", caption: "olha" } },
      { from: "556187654321", id: "wamid.E", type: "reaction", reaction: { message_id: "wamid.A", emoji: "👍" } },
      text("wamid.F", "   "),
    ] }));
    expect(batch.messages.map((m) => [m.externalId, m.kind, m.text])).toEqual([["wamid.B", "audio", ""], ["wamid.C", "texto", "Agendar"], ["wamid.D", "imagem", "olha"]]);
    expect(batch.messages[0].media).toEqual({ fileId: "MEDIA1", mime: "audio/ogg; codecs=opus" });
  });
  it("número de outro país: sem telefone padronizado, mas a conversa funciona", () => {
    const [batch] = parseWhatsApp(hook("111", { contacts: [{ wa_id: "14155550100" }], messages: [{ from: "14155550100", id: "wamid.G", type: "text", text: { body: "hi" } }] }));
    expect(batch.messages[0].from).toEqual({ id: "14155550100", name: null, phone: null });
  });
  it("situação de entrega, com o motivo da falha", () => {
    const [batch] = parseWhatsApp(hook("111", { statuses: [
      { id: "wamid.X", status: "delivered", recipient_id: "556187654321" },
      { id: "wamid.Y", status: "failed", recipient_id: "556187654321", errors: [{ code: 131030, title: "Recipient phone number not in allowed list", error_data: { details: "Add it to the list" } }] },
      { id: "wamid.Z", status: "deleted" },
    ] }));
    expect(batch.statuses).toEqual([
      { externalId: "wamid.X", status: "entregue", error: null },
      { externalId: "wamid.Y", status: "falhou", error: "131030 Recipient phone number not in allowed list: Add it to the list" },
    ]);
  });
  it("cada número (empresa) fica separado; avisos que não são do WhatsApp são ignorados", () => {
    const two = hook("111", { contacts, messages: [text("wamid.1", "oi")] });
    two.entry.push(hook("222", { contacts, messages: [text("wamid.2", "oi")] }).entry[0]);
    expect(parseWhatsApp(two).map((b) => [b.phoneNumberId, b.messages[0].externalId])).toEqual([["111", "wamid.1"], ["222", "wamid.2"]]);
    expect(parseWhatsApp({ object: "page", entry: [] })).toEqual([]);
    expect(parseWhatsApp(null)).toEqual([]);
    expect(whatsapp.parse(two)?.externalId).toBe("wamid.1");
  });
});

describe("WhatsApp: segurança e conexão", () => {
  it("só aceita aviso assinado com a chave secreta do app", () => {
    const raw = JSON.stringify(hook("111", { contacts, messages: [text("wamid.A", "Oi")] }));
    const sig = `sha256=${createHmac("sha256", "segredo").update(raw).digest("hex")}`;
    expect(validWhatsAppSignature(raw, sig, "segredo")).toBe(true);
    expect(validWhatsAppSignature(new TextEncoder().encode(raw), sig, "segredo")).toBe(true);
    expect(validWhatsAppSignature(raw.replace("Oi", "Oi!"), sig, "segredo")).toBe(false);
    expect(validWhatsAppSignature(raw, sig, "outro")).toBe(false);
    expect(validWhatsAppSignature(raw, null, "segredo")).toBe(false);
  });
  it("formato dos dados colados em Canais", () => {
    expect(validWhatsAppId("1333516293179938")).toBe(true);
    expect(validWhatsAppId("abc")).toBe(false);
    expect(validWhatsAppToken(`EAA${"x".repeat(150)}`)).toBe(true);
    expect(validWhatsAppToken("123456789:AAH")).toBe(false);
  });
});

describe("Situação da entrega só anda para frente", () => {
  it("enviada → entregue → lida; aviso atrasado não volta atrás", () => {
    expect(nextDeliveryStatus("enviada", "entregue")).toBe("entregue");
    expect(nextDeliveryStatus("entregue", "lida")).toBe("lida");
    expect(nextDeliveryStatus("lida", "entregue")).toBeNull();
    expect(nextDeliveryStatus("entregue", "enviada")).toBeNull();
  });
  it("falha só antes de entregar; depois de falhar, nada muda", () => {
    expect(nextDeliveryStatus("enviada", "falhou")).toBe("falhou");
    expect(nextDeliveryStatus("lida", "falhou")).toBeNull();
    expect(nextDeliveryStatus("falhou", "entregue")).toBeNull();
  });
});
