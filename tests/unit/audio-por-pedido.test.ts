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
      "Me mande um áudio informando se vocês atendem sábado.",
      "Me mande em áudio, estou dirigindo agora, não posso ler.",
      "Me mande um áudio se vocês tem estacionamento",
      "Mande a resposta em áudio, por favor",
      "Pode me mandar um áudio?",
      "Grava um áudio pra mim",
      "Envie por voz",
      "Em áudio",
      "Por áudio!",
      "Áudio",
      "Sim, em áudio",
      "Prefiro receber em áudio",
      "Só por áudio",
      "Não consigo ler agora",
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
      "vocês mandaram um áudio ontem?",
      "Mandei um áudio agora há pouco",
      "O áudio ficou ruim",
      "Quero saber o preço",
      "Oi, tudo bem? Queria saber o horário da aula de sábado", // áudio transcrito sem pedido de resposta em áudio
    ]) expect(wantsVoiceReply(t)).toBe(false);
  });
});
