import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseEvolutionMessage } from "@/lib/gateway/evolution-parser";
import { classify, compareContact, decide, normalizeInput, type Candidate } from "@/lib/contact-match-rules";

// Fixtures SINTÉTICAS e anonimizadas (números 55119000000xx, "Pessoa N", textos de exemplo), no formato da documentação da
// Evolution. Devem ser conferidas/substituídas por capturas anonimizadas do ensaio (roteiro T-1, Parte 8).
const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "evolution", `${name}.json`), "utf8"));

describe("Evolution → formato único: o que vira mensagem", () => {
  it("texto: identidade pelo telefone padronizado, chatId com o número do jid, id externo com o nome do gateway", () => {
    expect(parseEvolutionMessage(fx("texto"))).toEqual({
      instance: "ensaio1", fromMe: false, sentAt: "2025-10-09T08:53:20.000Z",
      msg: { externalId: "evolution:ID0001", from: { id: "5511900000001", name: "Pessoa 1", phone: "5511900000001" }, chatId: "5511900000001", kind: "texto", text: "texto de exemplo" },
    });
  });
  it("texto estendido, mensagem temporária e resposta de botão viram texto", () => {
    expect(parseEvolutionMessage(fx("texto-estendido"))?.msg).toMatchObject({ kind: "texto", text: "texto de exemplo com link" });
    expect(parseEvolutionMessage(fx("temporaria"))?.msg).toMatchObject({ kind: "texto", text: "texto temporario de exemplo" });
    expect(parseEvolutionMessage(fx("botao-resposta"))?.msg).toMatchObject({ kind: "texto", text: "Sim" });
  });
  it("áudio guarda o id da mensagem para baixar, o tipo sem parâmetros e a duração; nunca é descartado", () => {
    expect(parseEvolutionMessage(fx("audio"))?.msg).toMatchObject({ kind: "audio", text: "", media: { fileId: "ID0004", mime: "audio/ogg", seconds: 7 } });
  });
  it("imagem (com legenda), figurinha, documento e localização entram com marcador, não somem em silêncio", () => {
    expect(parseEvolutionMessage(fx("imagem-legenda"))?.msg).toMatchObject({ kind: "imagem", text: "legenda de exemplo" });
    expect(parseEvolutionMessage(fx("figurinha"))?.msg).toMatchObject({ kind: "imagem", text: "" });
    expect(parseEvolutionMessage(fx("documento"))?.msg).toMatchObject({ kind: "arquivo", text: "documento de exemplo" });
    expect(parseEvolutionMessage(fx("localizacao"))?.msg).toMatchObject({ kind: "arquivo", text: "" });
  });
  it("celular antigo sem o nono dígito vira o mesmo telefone padronizado (a mesma pessoa), respondendo no número do jid", () => {
    expect(parseEvolutionMessage(fx("celular-sem-nono-digito"))?.msg).toMatchObject({ from: { id: "5511980000004", phone: "5511980000004" }, chatId: "551180000004" });
  });
  it("@lid com remoteJidAlt: usa o telefone real; @lid sem telefone: a identidade é o próprio @lid, sem inventar número", () => {
    expect(parseEvolutionMessage(fx("lid-com-telefone"))?.msg).toMatchObject({ from: { id: "5511900000002", phone: "5511900000002" }, chatId: "5511900000002" });
    expect(parseEvolutionMessage(fx("lid-sem-telefone"))?.msg).toMatchObject({ from: { id: "100000000000003@lid", phone: null }, chatId: "100000000000003@lid" });
  });
  it("remetente desconhecido nunca é motivo de descarte: qualquer número entra", () => {
    const b = fx("texto");
    b.data.key.remoteJid = "5521900000077@s.whatsapp.net";
    expect(parseEvolutionMessage(b)?.msg.from.id).toBe("5521900000077");
  });
});

describe("Evolution → formato único: o que NÃO vira mensagem", () => {
  it.each(["grupo", "status", "enviada-por-nos", "reacao", "apagada", "texto-vazio", "conexao"])("%s", (n) => {
    expect(parseEvolutionMessage(fx(n))).toBeNull();
  });
  it("aceita o nome do evento em maiúsculas e dados em lista, e recusa entradas inválidas", () => {
    const b = fx("texto");
    expect(parseEvolutionMessage({ ...b, event: "MESSAGES_UPSERT", data: [b.data] })?.msg.externalId).toBe("evolution:ID0001");
    for (const bad of [null, "x", 1, [], {}, { event: "messages.upsert" }, { ...b, instance: "" }, { ...b, data: { ...b.data, key: { ...b.data.key, id: "" } } }]) {
      expect(parseEvolutionMessage(bad)).toBeNull();
    }
  });
  it("corta texto enorme em 4000 caracteres", () => {
    const b = fx("texto");
    b.data.message.conversation = "a".repeat(5000);
    expect(parseEvolutionMessage(b)?.msg.text).toHaveLength(4000);
  });
});

describe("@lid sem telefone: identidade própria, nunca associada a outro contato", () => {
  it("mesmo com nome igual ao de um cadastro que tem telefone, não há correspondência: o contato é novo", () => {
    const msg = parseEvolutionMessage(fx("lid-sem-telefone"))!.msg;
    expect(msg.from.phone).toBeNull();
    expect(msg.from.id).toBe("100000000000003@lid");
    const existente: Candidate = { id: "c1", name: "Pessoa 3", phone: "5511900000003", email: null, cpf: null, birthday: null, needs_review: false };
    const input = { name: msg.from.name, phone: msg.from.phone };
    const m = compareContact(input, normalizeInput(input), existente);
    expect(m).toBeNull();
    expect(classify(m ? [m] : [])).toBe("novo");
    expect(decide("canal", "novo", { onStrong: "reutilizar" })).toBe("criar");
  });
});

describe("fixtures: nenhum dado real", () => {
  it("só números fictícios, sem base64 longo, sem chave, sem endereço", () => {
    const dir = join(__dirname, "fixtures", "evolution");
    for (const f of readdirSync(dir)) {
      const t = readFileSync(join(dir, f), "utf8");
      for (const n of t.match(/\d{10,}/g) ?? []) expect(n, f).toMatch(/^(55119000000|5511800000|1000000000000|12036300000|1760000000)/);
      expect(t, f).not.toMatch(/[A-Za-z0-9+/]{100,}/);
      expect(t, f).not.toMatch(/https?:\/\//);
      expect(JSON.parse(t).apikey ?? "[removido]", f).toBe("[removido]");
    }
  });
});

describe("Evolution: áudio leva a referência para o download", () => {
  it("media.ref traz só a chave e o audioMessage do webhook, para a Evolution baixar sem consultar o banco dela", () => {
    const m = parseEvolutionMessage(fx("audio"))!.msg;
    expect(m.media?.fileId).toBe("ID0004");
    const ref = m.media?.ref as { key: { id: string }; message: Record<string, Record<string, unknown>> };
    expect(ref.key.id).toBe("ID0004");
    expect(Object.keys(ref.message)).toEqual(["audioMessage"]);
    expect(ref.message.audioMessage).toMatchObject({ directPath: "/v/fixture-0004", mediaKey: { 0: 1, 1: 2, 2: 3 }, mimetype: "audio/ogg; codecs=opus" });
  });
  it("o corpo da mensagem (texto, id, remetente) não leva a referência: ela fica só em media", () => {
    const m = parseEvolutionMessage(fx("audio"))!.msg;
    expect(m).toMatchObject({ kind: "audio", text: "", externalId: "evolution:ID0004" });
    expect(JSON.stringify({ ...m, media: undefined })).not.toMatch(/mediaKey|directPath|fixture-0004/);
  });
  it("texto não tem media nem referência", () => {
    expect(parseEvolutionMessage(fx("texto"))?.msg.media).toBeUndefined();
  });
});

describe("Evolution → formato único: fromMe (equipe pelo celular)", () => {
  it("por padrão o eco é descartado; com includeFromMe vem marcado, sem usar o pushName como nome do contato", () => {
    expect(parseEvolutionMessage(fx("enviada-por-nos"))).toBeNull();
    const r = parseEvolutionMessage(fx("enviada-por-nos"), { includeFromMe: true });
    expect(r).toMatchObject({ fromMe: true, instance: "ensaio1", msg: { externalId: "evolution:ID0015", kind: "texto", text: "texto de exemplo", from: { id: "5511900000001", name: null } } });
  });
  it("grupo e status continuam descartados mesmo com includeFromMe", () => {
    for (const n of ["grupo", "status"]) expect(parseEvolutionMessage(fx(n), { includeFromMe: true })).toBeNull();
  });
});

describe("F55: mensagem enviada pelo celular da equipe x pela Naya/WhatsApp Web", () => {
  const IOS = "3A" + "B".repeat(18), ANDROID21 = "A".repeat(21), ANDROID32 = "C".repeat(32), WEB = "3EB0" + "D".repeat(18);
  it("ids de aparelho da equipe contam (inclusive o formato real 2A visto em produção); o formato da Naya e do WhatsApp Web, não", async () => {
    const { sentFromPhone } = await import("@/lib/gateway/evolution-parser");
    expect(sentFromPhone(IOS)).toBe(true);
    expect(sentFromPhone(ANDROID21)).toBe(true);
    expect(sentFromPhone(ANDROID32)).toBe(true);
    expect(sentFromPhone(WEB)).toBe(false);
    expect(sentFromPhone("2A" + "E".repeat(18))).toBe(true); // formato da resposta real de celular no Break Glass (06/12/2026)
    expect(sentFromPhone("3EB0" + "1".repeat(18))).toBe(false); // id gerado pelo Baileys para o que a Naya envia
    expect(sentFromPhone("")).toBe(false);
  });
  it("fromPhone só aparece em mensagem nossa (fromMe); mensagem do cliente não leva a marca", () => {
    const ours = fx("enviada-por-nos"); ours.data.key.id = IOS;
    expect(parseEvolutionMessage(ours, { includeFromMe: true })).toMatchObject({ fromMe: true, fromPhone: true });
    const web = fx("enviada-por-nos"); web.data.key.id = WEB;
    expect(parseEvolutionMessage(web, { includeFromMe: true })).toMatchObject({ fromMe: true, fromPhone: false });
    const theirs = fx("texto"); theirs.data.key.id = IOS;
    expect(parseEvolutionMessage(theirs, { includeFromMe: true })).not.toHaveProperty("fromPhone");
  });
});
