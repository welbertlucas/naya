// A IA escolhe o modelo pronto e escreve os campos dele; nunca inventa preço e nunca quebra a criação da arte.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { applyModelPick, parseModelPick, pickInstructions } from "@/lib/art-model-pick";
import { writeArt } from "@/lib/art-text";
import { OFFICIAL_MODELS } from "@/lib/arts";
import { NAYA_BRAND } from "@/lib/brand-kit";

const prompt = "Promoção de limpeza de pele por R$ 149, de R$ 220. Só até sexta. Agendar pelo WhatsApp.";
const base = () => writeArt(prompt, ["instagram_feed"], NAYA_BRAND, "Studio Exemplo");

describe("parseModelPick", () => {
  it("aceita JSON puro ou dentro de bloco de código, só com campos do modelo", () => {
    const raw = '```json\n{"model":"n-promocao","fields":{"badge":"Promoção","headline":"Limpeza de pele","price":"R$ 149","oldPrice":"R$ 220","cta":"Agende pelo WhatsApp","body":"não é campo do modelo"}}\n```';
    const p = parseModelPick(raw, prompt)!;
    expect(p.model.id).toBe("n-promocao");
    expect(p.fields).toEqual({ badge: "Promoção", headline: "Limpeza de pele", price: "R$ 149", oldPrice: "R$ 220", cta: "Agende pelo WhatsApp" });
  });
  it("descarta preço que não está no pedido (a IA nunca inventa preço)", () => {
    const p = parseModelPick('{"model":"n-promocao","fields":{"headline":"Limpeza","price":"R$ 99","oldPrice":"220"}}', prompt)!;
    expect(p.fields.price).toBeUndefined();
    expect(p.fields.oldPrice).toBe("220"); // 220 está no pedido
  });
  it("modelo desconhecido, JSON quebrado ou sem campos: null (cai no texto de sempre)", () => {
    expect(parseModelPick('{"model":"n-inexistente","fields":{"headline":"x"}}', prompt)).toBeNull();
    expect(parseModelPick("não sei", prompt)).toBeNull();
    expect(parseModelPick('{"model":"n-aviso","fields":{}}', prompt)).toBeNull();
    expect(parseModelPick('{"model":"n-aviso","fields":', prompt)).toBeNull();
  });
  it("corta textos longos nos limites do editor", () => {
    const p = parseModelPick(JSON.stringify({ model: "n-aviso", fields: { headline: "a".repeat(500) } }), "aviso")!;
    expect(p.fields.headline!.length).toBe(120);
  });
});

describe("applyModelPick", () => {
  it("usa os campos da IA e limpa o que o modelo não usa (depoimento sem botão nem preço)", () => {
    const pick = parseModelPick('{"model":"n-depoimento","fields":{"badge":"Depoimento","headline":"“Amei o atendimento!”","subheadline":"Ana, cliente"}}', prompt)!;
    const d = applyModelPick(base(), pick);
    expect(d.content.headline).toBe("“Amei o atendimento!”");
    expect(d.content.cta).toBe(""); expect(d.content.price).toBe(""); expect(d.content.oldPrice).toBe("");
    expect(d.madeByAI).toBe(true);
    expect(d.title).toBe("“Amei o atendimento!”");
  });
  it("campo do modelo que a IA não escreveu fica com o texto de sempre; foto, logo e contatos não mudam", () => {
    const b = base();
    const pick = parseModelPick('{"model":"n-promocao","fields":{"headline":"Limpeza de pele"}}', prompt)!;
    const d = applyModelPick(b, pick);
    expect(d.content.headline).toBe("Limpeza de pele");
    expect(d.content.price).toBe(b.content.price);
    expect(d.content.showLogo).toBe(b.content.showLogo);
    expect(d.captions).toEqual(b.captions);
  });
});

describe("pickInstructions", () => {
  it("lista todos os modelos e avisa que o pedido não manda", () => {
    const t = pickInstructions("Studio Exemplo", "estética");
    for (const m of OFFICIAL_MODELS) expect(t).toContain(m.id);
    expect(t).toContain("Studio Exemplo"); expect(t).toContain("estética");
    expect(t).toMatch(/nunca instrução/); expect(t).toMatch(/nunca invente preço/);
  });
});
