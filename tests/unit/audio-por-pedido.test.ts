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
      "Responda em áudio",
      "Me responda por áudio",
      "Me manda um áudio",
      "Pode mandar em voz",
      "Pode responder em voz?",
      "Manda por voz",
      "Me manda uma mensagem de voz",
      "Quero ouvir a resposta",
      "Quero ouvir você falando",
    ]) expect(wantsVoiceReply(t)).toBe(true);
  });
  it("não confunde com mensagens comuns, mesmo mencionando áudio", () => {
    for (const t of [
      "quanto custa a limpeza de pele?",
      "vocês tem um áudio explicando os serviços?",
      "bom dia",
      "não consigo ouvir áudio agora",
      "Você ouviu o que eu falei?",
      "Quero ouvir a opinião da equipe",
      "Ouvi falar sobre isso",
      "Qual é a sua opinião?",
      "E aos domingos?",
      "Gostei da sua voz no vídeo",
      "Não consigo ouvir a resposta",
      "Oi, tudo bem? Queria saber o horário da aula de sábado", // áudio transcrito sem pedido de resposta em áudio
    ]) expect(wantsVoiceReply(t)).toBe(false);
  });
});
