// F42: o consumo financeiro mostrado à empresa é ESTIMATIVA (D0: ai_usage.cost_micros é estimado pela Naya; quem cobra é o provedor da IA).
// Guardas estáticas sobre as duas telas da empresa que exibem valor em dólar: o rótulo existe e as FÓRMULAS não mudaram (só o texto mudou).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const iaPage = read("src/app/c/[slug]/configuracoes/ia/page.tsx");
const provaPage = read("src/app/c/[slug]/cerebro/prova/page.tsx");

describe("F42: Configurações > Inteligência artificial (limite de gasto por dia)", () => {
  it("o gasto de hoje é rotulado como estimativa, inclusive no contexto do teto", () => {
    expect(iaPage).toContain("Hoje (estimativa):");
    expect(iaPage).toContain("cerca de US$");
    expect(iaPage).toContain("estimativa calculada pela Naya");
    expect(iaPage).toContain("pode diferir da cobrança do seu provedor de IA");
    expect(iaPage).toContain("o teto vale sobre essa estimativa");
  });

  it("a fórmula do valor exibido não mudou (micros / 1.000.000, 2 casas, vírgula) nem a origem (ai_spend_today)", () => {
    expect(iaPage).toContain('(today.cost_micros / 1_000_000).toFixed(2).replace(".", ",")');
    expect(iaPage).toContain('budget.toFixed(2).replace(".", ",")');
    expect(iaPage).toContain('supabase.rpc("ai_spend_today", { target: client.id })');
  });

  it("a mensagem do teto zero e a orientação de 'Zero desliga a IA' continuam", () => {
    expect(iaPage).toContain("IA desligada pelo limite de gasto.");
    expect(iaPage).toContain("<b>Zero desliga a IA</b>");
    expect(iaPage).toContain("O teto vale para todas as IAs juntas.");
  });
});

describe("F42: Cérebro > Prova (custo de uma prova)", () => {
  it("o custo da prova é rotulado como estimado", () => {
    expect(provaPage).toContain("custo estimado ${usd(Number(current.cost_micros))}");
  });

  it("a fórmula do custo não mudou (micros / 1.000.000, 4 casas, vírgula) e a coluna lida continua cost_micros", () => {
    expect(provaPage).toContain('`US$ ${(micros / 1_000_000).toFixed(4).replace(".", ",")}`');
    expect(provaPage).toContain("cost_micros, run_by_name, created_at");
  });
});
