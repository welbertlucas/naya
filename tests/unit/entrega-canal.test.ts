import { describe, expect, it } from "vitest";
import { deliveryBlockReason } from "@/lib/core-rules";

const ok = { channelLabel: "Telegram", hasConversation: true, hasAdapter: true, connected: true, hasIdentity: true, hasAuth: true };

describe("deliveryBlockReason: por que a mensagem automática não saiu", () => {
  it("canal sem adaptador diz que ainda não envia mensagens automáticas", () => {
    expect(deliveryBlockReason({ ...ok, channelLabel: "Instagram", hasAdapter: false })).toBe("O canal Instagram ainda não envia mensagens automáticas.");
  });
  it("canal desconectado", () => {
    expect(deliveryBlockReason({ ...ok, connected: false })).toBe("O canal Telegram não está conectado.");
  });
  it("cliente sem conta naquele canal (ex.: só escreveu pelo site)", () => {
    expect(deliveryBlockReason({ ...ok, hasIdentity: false })).toMatch(/não tem conta neste canal \(Telegram\)/);
  });
  it("canal sem credencial manda reconectar", () => {
    expect(deliveryBlockReason({ ...ok, hasAuth: false })).toMatch(/Reconecte em Configurações → Canais/);
  });
  it("conversa inexistente", () => {
    expect(deliveryBlockReason({ ...ok, hasConversation: false })).toBe("Conversa não encontrada.");
  });
  it("tudo certo no banco: mensagem genérica com o nome do canal (falha veio do envio)", () => {
    expect(deliveryBlockReason(ok)).toBe("Não foi possível enviar pelo canal Telegram.");
  });
  it("a ordem é a do envio: sem adaptador vence desconectado", () => {
    expect(deliveryBlockReason({ ...ok, hasAdapter: false, connected: false })).toMatch(/ainda não envia/);
  });
});
