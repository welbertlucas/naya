import { describe, expect, it } from "vitest";
import { wantsVoiceReply } from "@/lib/core-rules";

describe("Resposta em áudio só quando o cliente pede", () => {
  it("reconhece o pedido digitado ou falado (a mesma checagem vale para os dois)", () => {
    for (const t of [
      "manda um áudio",
      "Manda em áudio, por favor",
      "responde em áudio",
      "pode responder falando?",
      "fala a resposta em áudio",
      "manda a resposta em áudio",
      "envia por áudio",
      "áudio por favor",
    ]) expect(wantsVoiceReply(t)).toBe(true);
  });
  it("não confunde com mensagens comuns, mesmo mencionando áudio", () => {
    for (const t of [
      "quanto custa a limpeza de pele?",
      "vocês tem um áudio explicando os serviços?",
      "bom dia",
      "não consigo ouvir áudio agora",
    ]) expect(wantsVoiceReply(t)).toBe(false);
  });
});
