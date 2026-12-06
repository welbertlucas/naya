// F62 (decisão do dono, 06/12/2026): a resposta livre da IA não pode citar preço, desconto ou "grátis" que não esteja no que ela recebeu
// (catálogo de serviços e textos do Cérebro usados na resposta). Conferência no código, antes de enviar ("limites garantidos no código").
// Barrada: o cliente recebe PRICE_GUARD_REPLY, a conversa vai para a equipe com os valores encontrados e a resposta não vira aprendizado.
// Compara VALORES, não a moeda nem o jeito de escrever: "R$ 150,00", "R$150", "150 reais" e "$150.00" (resposta em inglês) são o mesmo 150.

export const PRICE_GUARD_REPLY = "Vou confirmar esse valor com a equipe e já te respondo por aqui. 😊";

const NUM = String.raw`\d{1,3}(?:[.\s]\d{3})+(?:,\d{1,2})?|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
// Dinheiro: com símbolo antes (R$, US$, $, BRL) ou com a palavra depois (reais, real, dólares, pesos, BRL).
const MONEY_BEFORE = new RegExp(String.raw`(?:R\$|US\$|\$|BRL)\s?(${NUM})`, "gi");
const MONEY_AFTER = new RegExp(String.raw`(${NUM})\s?(?:reais|real|d[oó]lares|dollars?|BRL)\b`, "gi"); // sem "pesos": na academia é anilha
// Só nas FONTES (o que o dono escreveu no Cérebro e documentos): número sem R$ perto de palavra de preço ("Mensal: 150", "150/mês", "3x 99,90")
// ou com centavos ("150,00"). Na resposta da IA vale só com moeda, para "30 min" ou "turma de 20" não virarem preço.
const SRC_AFTER = new RegExp(String.raw`(${NUM})\s?(?:\/|por|ao|no)?\s?(?:m[eê]s|mensal|ano|anual|semestre|semestral|trimestre|trimestral|à vista|a vista)`, "gi");
const SRC_BEFORE = new RegExp(String.raw`(?:mensal|mensalidade|anual|semestral|trimestral|plano|valor|pre[çc]o|matr[íi]cula|taxa|di[áa]ria|avulsa|\d+\s?x)\s*(?:de|:|-|=|por)?\s*(${NUM})`, "gi");
const SRC_CENTS = /(?<![\d.,])(\d{1,3}(?:\.\d{3})*,\d{2})(?![\d])/g;
const PERCENT = new RegExp(String.raw`(\d{1,3}(?:[.,]\d{1,2})?)\s?(?:%|por\s?cento|percent|por\s?ciento)`, "gi");
const DISCOUNT = /descont|discount|descuento|\boff\b|promo|abatimento/i;
const FREE = /\b(gr[aá]tis|gratuit[oa]s?|gratuitamente|sem\s+custo|sem\s+taxa|isent[oa]s?|isen[çc][ãa]o|de\s+gra[çc]a|free(?:\s+of\s+charge)?|sin\s+costo)\b/i;

// "1.234,56" e "1,234.56" -> 1234.56; "150" -> 150; "129,9" -> 129.9. Sempre em centavos inteiros, para comparar sem erro de arredondamento.
export function toCents(raw: string): number | null {
  const s = raw.replace(/\s/g, "");
  let n: number;
  const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? "." : ",";
    const thou = dec === "." ? "," : ".";
    n = Number(s.split(thou).join("").replace(dec, "."));
  } else if (lastComma >= 0 || lastDot >= 0) {
    const sep = lastComma >= 0 ? "," : ".";
    const parts = s.split(sep);
    const tail = parts[parts.length - 1];
    n = parts.length === 2 && tail.length <= 2 ? Number(parts.join(".")) : Number(parts.join(""));
  } else n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

const collect = (text: string, re: RegExp) => {
  const out: number[] = [];
  for (const m of text.matchAll(re)) { const c = toCents(m[1]); if (c !== null) out.push(c); }
  return out;
};

export const moneyIn = (text: string) => [...collect(text, MONEY_BEFORE), ...collect(text, MONEY_AFTER)];
export const percentsIn = (text: string) => collect(text, PERCENT);
export const mentionsFree = (text: string) => FREE.test(text);
const sourceMoneyIn = (text: string) => [...moneyIn(text), ...collect(text, SRC_AFTER), ...collect(text, SRC_BEFORE), ...collect(text, SRC_CENTS)];

export type PriceCheck = { ok: true } | { ok: false; problems: string[] };

const brl = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;

// sources: tudo o que a IA recebeu de informação da empresa (instruções com o contexto do Cérebro, preços do catálogo, respostas anteriores da Naya).
// "Grátis" vale quando as fontes falam em grátis/gratuito ou têm algum preço zero (o catálogo escreve "gratuito" para preço 0).
export function checkPrices(reply: string, sources: string[]): PriceCheck {
  const all = sources.join("\n");
  const money = new Set(sourceMoneyIn(all));
  const percents = new Set(percentsIn(all));
  const problems: string[] = [];
  for (const c of new Set(moneyIn(reply))) {
    if (c === 0 ? !(money.has(0) || mentionsFree(all)) : !money.has(c)) problems.push(brl(c));
  }
  // Porcentagem só conta como desconto quando a resposta fala em desconto/promoção ("100% focado em você" não é preço).
  const discount = DISCOUNT.test(reply);
  for (const p of discount ? new Set(percentsIn(reply)) : []) if (!percents.has(p)) problems.push(`${(p / 100).toString().replace(".", ",")}%`);
  if (mentionsFree(reply) && !mentionsFree(all) && !money.has(0)) problems.push("grátis");
  return problems.length ? { ok: false, problems } : { ok: true };
}
