// Teto diário de gasto com IA por empresa. Funções puras (sem banco, sem rede), usadas por todos os pontos que decidem se a IA pode responder.
// Regras: sem configuração = padrão de 200 centavos; 0 = IA desligada (nunca "sem limite"); falha ao ler o gasto = IA não responde.

export const DEFAULT_DAILY_AI_BUDGET_CENTS = 200;
export const MAX_DAILY_AI_BUDGET_CENTS = 100000; // US$ 1.000 por dia (mesmo limite de set_ai_budget no banco)
// Unidade: o teto é em centavos de dólar; ai_usage.cost_micros é em milionésimos de dólar (costMicros em ai-prompt.ts:
// tokens × US$/milhão). 1 US$ = 1.000.000 micros, então 1 centavo = 10.000 micros.
export const MICROS_PER_CENT = 10_000;

export type Spend = { cost_micros?: number | null; budget_cents?: number | null };
// null = pode usar IA; "off" = teto em zero; "reached" = teto do dia atingido; "error" = não deu para ler o gasto.
export type BudgetBlock = "off" | "reached" | "error" | null;

export function budgetBlock(spend: Spend | null | undefined, readFailed = false): BudgetBlock {
  if (readFailed || !spend) return "error"; // lado seguro: sem leitura do gasto, a IA não responde
  const cents = spend.budget_cents ?? DEFAULT_DAILY_AI_BUDGET_CENTS;
  if (cents <= 0) return "off";
  return Number(spend.cost_micros ?? 0) < cents * MICROS_PER_CENT ? null : "reached";
}

export const isUnderBudget = (spend: Spend | null | undefined, readFailed = false) => budgetBlock(spend, readFailed) === null;

// Texto para a equipe quando a IA não pode ser usada por causa do teto. "reached" usa o texto de cada tela.
export function budgetNotice(block: BudgetBlock, reachedText: string) {
  if (block === "off") return "A IA está desligada porque o limite diário de gasto está em zero. Para ligar, coloque um valor em Configurações → Inteligência artificial.";
  if (block === "error") return "Não foi possível conferir o gasto de IA agora, então a IA não foi usada. Tente de novo em instantes.";
  return reachedText;
}

// Campo "Teto diário (em dólares)": aceita "1,50" ou "1.50". Vazio, só espaços, texto inválido ou negativo = null (mantém o valor atual).
// Só um número igual a zero digitado de propósito vira 0. Acima do máximo, fica no máximo.
export function parseBudgetCents(raw: string): number | null {
  const t = raw.trim().replace(/^US\$\s*/i, "").replace(/\s/g, "");
  if (!/^\d+([.,]\d{1,2})?$/.test(t)) return null; // inclui negativo, "abc", "1,2,3" e vazio
  return Math.min(Math.round(Number(t.replace(",", ".")) * 100), MAX_DAILY_AI_BUDGET_CENTS);
}
