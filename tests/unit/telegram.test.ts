import { describe, expect, it } from "vitest";
import { splitText } from "@/lib/channels/adapter";
import { parseTelegram, validTelegramToken } from "@/lib/channels/telegram";
import { isOptOut, privacyNotice, rateLimited, toTurns } from "@/lib/core-rules";

const update = (message: object) => ({ update_id: 1, message });
const from = { id: 555, is_bot: false, first_name: "Carla", last_name: "Souza" };

describe("Telegram: mensagem que chega vira o formato único", () => {
  it("texto de uma pessoa em conversa direta", () => {
    expect(parseTelegram(update({ message_id: 10, chat: { id: 555, type: "private" }, from, text: "Quanto custa a limpeza?" }))).toEqual({
      externalId: "555:10", from: { id: "555", name: "Carla Souza" }, chatId: "555", kind: "texto", text: "Quanto custa a limpeza?",
    });
  });
  it("/start (primeiro toque no bot) vira “oi” para abrir o menu", () => {
    expect(parseTelegram(update({ message_id: 1, chat: { id: 555, type: "private" }, from, text: "/start" }))?.text).toBe("oi");
  });
  it("áudio e foto são reconhecidos; grupo, bot e outros tipos de atualização são ignorados", () => {
    expect(parseTelegram(update({ message_id: 2, chat: { id: 555, type: "private" }, from, voice: { file_id: "AwAD", mime_type: "audio/ogg", duration: 7 } }))).toMatchObject({
      kind: "audio", media: { fileId: "AwAD", mime: "audio/ogg", seconds: 7 },
    });
    expect(parseTelegram(update({ message_id: 3, chat: { id: 555, type: "private" }, from, photo: [{}], caption: "olha" }))).toMatchObject({ kind: "imagem", text: "olha" });
    expect(parseTelegram(update({ message_id: 4, chat: { id: -99, type: "group" }, from, text: "oi" }))).toBeNull();
    expect(parseTelegram(update({ message_id: 5, chat: { id: 555, type: "private" }, from: { ...from, is_bot: true }, text: "oi" }))).toBeNull();
    expect(parseTelegram({ update_id: 2, edited_message: {} })).toBeNull();
    expect(parseTelegram(null)).toBeNull();
  });
  it("token do BotFather", () => {
    expect(validTelegramToken("123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw")).toBe(true);
    expect(validTelegramToken("sk-abc")).toBe(false);
  });
});

describe("Núcleo", () => {
  it("texto longo é partido no limite do canal (4.096 no Telegram), de preferência entre parágrafos", () => {
    const parts = splitText(`${"a".repeat(3000)}\n\n${"b".repeat(3000)}`, 4096);
    expect(parts).toEqual(["a".repeat(3000), "b".repeat(3000)]);
    expect(splitText("x".repeat(9000), 4096).every((p) => p.length <= 4096)).toBe(true);
    expect(splitText("oi", 4096)).toEqual(["oi"]);
  });
  it("LGPD: aviso de privacidade e SAIR", () => {
    expect(privacyNotice("Studio Exemplo")).toContain("SAIR");
    expect(isOptOut("SAIR")).toBe(true);
    expect(isOptOut("Parar")).toBe(true);
    expect(isOptOut("quero sair mais cedo amanhã")).toBe(false);
  });
  it("proteção de custo: mais de 6 mensagens por minuto do mesmo contato, a Naya espera", () => {
    expect(rateLimited(6)).toBe(false);
    expect(rateLimited(7)).toBe(true);
  });
  it("histórico: a resposta da Naya guarda o menu e o idioma para a próxima decisão", () => {
    const turns = toTurns([
      { direction: "in", body: "oi", payload: null },
      { direction: "out", body: "1️⃣ Agendar…", payload: { layer: "menu", menu: ["agendar", "precos"], language: "en" } },
    ]);
    expect(turns).toEqual([{ from: "cliente", text: "oi" }, { from: "naya", text: "1️⃣ Agendar…", layer: "menu", menu: ["agendar", "precos"], language: "en" }]);
  });
});
