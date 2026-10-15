// Custo ESTIMADO do que a Naya paga com a chave da plataforma (decisão D0; ai_usage.cost_owner = 'platform').
// Unidade igual à de ai_usage.cost_micros: milionésimos de dólar. Preço em US$ por milhão = micros por unidade,
// então o custo é preço × quantidade, arredondado. É estimativa para o painel da equipe: o gasto real depende da cota
// grátis (Azure F0, cota do Gemini) e da fatura do provedor.
// Preços públicos conferidos em 14/10/2026: Gemini Embedding (ai.google.dev/gemini-api/docs/pricing, US$ 0,20 por 1M de
// tokens), Azure Speech voz neural S1 (US$ 15 por 1M de caracteres) e Azure Translator S1 (US$ 10 por 1M de caracteres),
// pela tabela pública prices.azure.com. Ouvir (Speech to Text, US$ 1 por hora de áudio) não entra: o registro não guarda a duração.

export const PLATFORM_PRICES = {
  embeddingPerMTokens: 0.2,
  speechPerMChars: 15,
  translatePerMChars: 10,
} as const;

const micros = (price: number, units: number) => (Number.isFinite(units) && units > 0 ? Math.round(price * units) : 0);

export const embeddingCostMicros = (tokens: number) => micros(PLATFORM_PRICES.embeddingPerMTokens, tokens);
export const speechCostMicros = (chars: number) => micros(PLATFORM_PRICES.speechPerMChars, chars);
export const translationCostMicros = (chars: number) => micros(PLATFORM_PRICES.translatePerMChars, chars);
