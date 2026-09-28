import { describe, expect, it } from "vitest";
import type { Knowledge, ReplySettings } from "@/lib/reply";
import { replyWithTranslation, type TranslateFn } from "@/lib/translated-reply";

// Tradutor de mentira: um dicionário fixo, e anota o que foi traduzido.
const DICT: Record<string, { pt: string; lang: string }> = {
  "¿Abren los sábados?": { pt: "Vocês abrem aos sábados?", lang: "es" },
  "Ouvrez-vous le samedi ?": { pt: "Vocês abrem no sábado?", lang: "fr" },
  "Do you open on Saturday?": { pt: "Vocês abrem no sábado?", lang: "en" },
  "它們位於哪裡？": { pt: "Onde eles estão localizados?", lang: "zh-Hant" },
  "Где они расположены?": { pt: "Onde eles estão?", lang: "ru" },
  "Où se trouvent-ils ?": { pt: "Onde eles estão?", lang: "fr" },
};
function fake() {
  const calls: string[] = [];
  const tr: TranslateFn = async (texts, to) => {
    calls.push(`${to}:${texts[0]}`);
    if (to === "pt") { const d = DICT[texts[0]]; return d ? { texts: [d.pt], detected: d.lang } : { texts, detected: "pt" }; }
    return { texts: [`[${to}] ${texts[0]}`], detected: "pt" };
  };
  return { tr, calls };
}

const k: Knowledge = {
  company: "Studio", assistant: "Naya", topics: { horarios: "Segunda a sábado, 9h às 18h." }, offerings: [], bookingUrl: null,
  faqs: [{ question: "Do you open on Saturday?", answer: "Yes, 9am to 6pm!" }],
};
const s: ReplySettings = { mode: "cerebro_primeiro", menu: true, options: [], greeting: null, aiAvailable: false, languages: ["pt", "en", "es"] };

describe("tradução sem IA", () => {
  it("espanhol: traduz a pergunta, responde pelo Cérebro e traduz a resposta de volta", async () => {
    const { tr, calls } = fake();
    const r = await replyWithTranslation("¿Abren los sábados?", [], k, s, tr, null);
    expect(r).toMatchObject({ layer: "cerebro", langCode: "es", language: "es", text: "[es] Segunda a sábado, 9h às 18h." });
    expect(calls).toEqual(["pt:¿Abren los sábados?", "es:Segunda a sábado, 9h às 18h."]);
  });
  it("resposta aprovada no mesmo idioma vem antes e não gasta tradução", async () => {
    const { tr, calls } = fake();
    expect(await replyWithTranslation("Do you open on Saturday?", [], k, s, tr, null)).toBeNull();
    expect(calls).toEqual([]);
  });
  it("francês só com “Outros idiomas” ligado", async () => {
    const off = fake();
    expect(await replyWithTranslation("Ouvrez-vous le samedi ?", [], k, s, off.tr, null)).toBeNull();
    const on = fake();
    const r = await replyWithTranslation("Ouvrez-vous le samedi ?", [], k, { ...s, languages: ["pt", "outros" as "pt"] }, on.tr, null);
    expect(r).toMatchObject({ langCode: "fr", text: "[fr] Segunda a sábado, 9h às 18h." });
  });
  it("português não passa pelo tradutor", async () => {
    const { tr, calls } = fake();
    expect(await replyWithTranslation("Vocês abrem no sábado?", [], k, { ...s, languages: ["pt", "outros" as "pt"] }, tr, null)).toBeNull();
    expect(calls).toEqual([]);
  });
  it("número do menu numa conversa em espanhol: responde e traduz para o espanhol", async () => {
    const { tr } = fake();
    const history = [{ from: "naya" as const, text: "1️⃣ …", layer: "menu" as const, menu: ["endereco" as const], language: "es" as const }];
    const kk = { ...k, topics: { ...k.topics, endereco: "Rua das Flores, 123" } };
    const r = await replyWithTranslation("1", history, kk, s, tr, "es");
    expect(r?.text).toContain("[es]");
    expect(r?.text).toContain("Rua das Flores, 123");
  });
  it("tradutor fora do ar: segue como antes (sem tradução)", async () => {
    expect(await replyWithTranslation("¿Abren los sábados?", [], k, s, async () => null, null)).toBeNull();
  });
  it("russo e chinês (letras fora do alfabeto latino) com “Outros idiomas”; chinês volta no mesmo tipo de escrita", async () => {
    const outros: ReplySettings = { ...s, languages: ["pt", "outros" as "pt"] };
    const kk = { ...k, topics: { ...k.topics, endereco: "Rua das Flores, 123" } };
    const zh = fake();
    expect(await replyWithTranslation("它們位於哪裡？", [], kk, outros, zh.tr, "fr")).toMatchObject({ layer: "cerebro", langCode: "zh-Hant", text: "[zh-Hant] Rua das Flores, 123" });
    const ru = fake();
    expect(await replyWithTranslation("Где они расположены?", [], kk, outros, ru.tr, null)).toMatchObject({ langCode: "ru", text: "[ru] Rua das Flores, 123" });
    const fr = fake();
    expect(await replyWithTranslation("Où se trouvent-ils ?", [], kk, outros, fr.tr, null)).toMatchObject({ layer: "cerebro", text: "[fr] Rua das Flores, 123" });
    // Sem “Outros idiomas”, não tenta traduzir.
    expect(await replyWithTranslation("它們位於哪裡？", [], kk, s, zh.tr, null)).toBeNull();
  });
});
