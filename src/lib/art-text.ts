import "server-only";
import { type ArtContent, DEFAULT_TEMPLATE, EMPTY_CONTENT, isTemplate, PLACEMENTS, type PlacementKey, type TemplateKey } from "@/lib/arts";
import type { Brand } from "@/lib/brand-kit";

// Textos da arte e legendas por canal, montados a partir do pedido (sem IA, sem custo).
// Com a IA ligada, ela poderá reescrever usando o Cérebro (mesmo formato).

export type ArtDraft = { title: string; content: ArtContent; captions: Record<string, string>; hashtags: string[]; template: TemplateKey; madeByAI: boolean };

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
export const pricesIn = (text: string) =>
  [...text.matchAll(/R\$\s?(\d{1,3}(?:\.\d{3})*(?:,\d{2})?|\d+(?:,\d{2})?)/g)].map((m) => Number(m[1].replace(/\./g, "").replace(",", ".")));

export function writeArt(prompt: string, placements: PlacementKey[], brand: Brand, company: string, template?: string): ArtDraft {
  const clean = prompt.replace(/\s+/g, " ").trim();
  const first = clean.split(/[.!?\n]/)[0] || clean;
  const price = pricesIn(clean).at(-1);
  const oldPrice = pricesIn(clean).length > 1 ? pricesIn(clean)[0] : undefined;
  const lower = clean.toLowerCase();
  const badge = /indique|indica/.test(lower) ? "Indique e ganhe" : /promo|desconto|oferta|black friday/.test(lower) ? "Promoção" : /novidade|lançamento|chegou/.test(lower) ? "Novidade" : /dica/.test(lower) ? "Dica" : /aviso|feriado|horário/.test(lower) ? "Aviso" : /dia das|natal|páscoa|namorados/.test(lower) ? "Data especial" : "";
  const headline = cut(first.replace(/(de\s+)?R\$\s?[\d.,]+(\s+por)?/gi, "").replace(/\s{2,}/g, " ").trim(), 60);
  const cta = /indique|indica/.test(lower) ? "Peça seu link" : "Agende pelo WhatsApp";
  const contact = [brand.whatsapp ? `WhatsApp ${brand.whatsapp}` : null, brand.site].filter(Boolean).join(" · ");
  const tag = `#${company.normalize("NFD").replace(/[^\w]/g, "").toLowerCase()}`;
  const tags = tag.length > 1 ? [tag] : [];
  const money = (n: number) => `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: n % 1 ? 2 : 0 })}`;
  const captions: Record<string, string> = {};
  for (const p of placements) {
    const kind = PLACEMENTS[p].caption;
    captions[kind] =
      kind === "whatsapp" ? `Oi, {primeiro_nome}! ${clean}\n\nQuer que eu reserve um horário para você? É só responder aqui 😊`
      : kind === "status" || kind === "stories" ? `${headline}${price ? ` · ${money(price)}` : ""} 👉 ${cta}`
      : kind === "google" ? `${clean} ${contact}`.trim()
      : `${clean}\n\n👉 ${cta}${contact ? `\n📍 ${contact}` : ""}\n\n${tags.join(" ")}`;
  }
  return {
    title: cut(headline || "Nova arte", 80),
    content: { ...EMPTY_CONTENT, badge, headline: headline || company, subheadline: cut(clean.slice(first.length).replace(/^[.!?\s]+/, ""), 110), price: price ? money(price) : "", oldPrice: oldPrice ? money(oldPrice) : "", cta },
    captions, hashtags: tags, template: isTemplate(template) ? template : DEFAULT_TEMPLATE, madeByAI: false,
  };
}
