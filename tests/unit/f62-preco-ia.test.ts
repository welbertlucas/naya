// F62: a resposta livre da IA só pode citar preço, desconto ou "grátis" que esteja no que ela recebeu (catálogo, Cérebro, respostas anteriores).
import { describe, expect, it } from "vitest";
import { checkPrices, moneyIn, toCents } from "@/lib/price-guard";

const CATALOG = ["- Plano mensal: R$ 150,00", "- Plano anual: de R$ 1.800,00 por R$ 1.500,00", "- Aula experimental: gratuito"];

describe("toCents", () => {
  it.each([["150", 15000], ["150,00", 15000], ["129,9", 12990], ["1.234,56", 123456], ["1,234.56", 123456], ["1.500", 150000], ["99.90", 9990]])("%s", (raw, cents) => {
    expect(toCents(raw)).toBe(cents);
  });
});

describe("moneyIn", () => {
  it("acha valores com R$, US$, $ e com 'reais' depois", () => {
    expect(moneyIn("Custa R$ 150,00, ou R$150 à vista, 150 reais, US$ 30 e $29.90")).toEqual([15000, 15000, 3000, 2990, 15000]);
  });
  it("não confunde horário, dia ou telefone com preço", () => {
    expect(moneyIn("Abrimos às 6h, de seg a sex, até dia 15. Ligue 61 99999-0000")).toEqual([]);
  });
});

describe("checkPrices", () => {
  it("valor do catálogo passa, escrito de qualquer jeito", () => {
    for (const r of ["O mensal sai por R$ 150,00.", "São R$150 por mês", "fica 150 reais", "The monthly plan is $150.00", "Anual por R$ 1.500"]) expect(checkPrices(r, CATALOG)).toEqual({ ok: true });
  });
  it("valor inventado é barrado e aparece na lista", () => {
    expect(checkPrices("O mensal está R$ 99,90 esta semana!", CATALOG)).toEqual({ ok: false, problems: ["R$ 99,90"] });
  });
  it("desconto inventado é barrado; porcentagem fora de contexto de preço não", () => {
    expect(checkPrices("Hoje tem 20% de desconto no mensal", CATALOG)).toEqual({ ok: false, problems: ["20%"] });
    expect(checkPrices("Nosso time é 100% focado em você", CATALOG)).toEqual({ ok: true });
    expect(checkPrices("Tem 10% de desconto no anual", [...CATALOG, "Promoção: 10% de desconto no plano anual"])).toEqual({ ok: true });
  });
  it("'grátis' só quando o catálogo ou o Cérebro falam em grátis", () => {
    expect(checkPrices("A aula experimental é grátis!", CATALOG)).toEqual({ ok: true });
    expect(checkPrices("A primeira semana é grátis!", ["- Plano mensal: R$ 150,00"])).toEqual({ ok: false, problems: ["grátis"] });
    expect(checkPrices("A matrícula sai sem custo", ["- Plano mensal: R$ 150,00"])).toEqual({ ok: false, problems: ["grátis"] });
  });
  it("preço escrito no Cérebro sem R$ também vale como fonte", () => {
    for (const src of ["Mensal: 150", "150/mês", "Plano anual 1.500", "Avulsa 40,00", "3x 99,90 no cartão"]) {
      const v = src.match(/[\d.,]+(?=\D*$)/)![0].replace(/,00$/, "");
      expect(checkPrices(`Fica R$ ${v}`, [src]), src).toEqual({ ok: true });
    }
  });
  it("número solto no Cérebro que não é preço não libera valor", () => {
    expect(checkPrices("A aula custa R$ 30", ["Aula de 30 min, turma de 20 alunos"])).toEqual({ ok: false, problems: ["R$ 30,00"] });
  });
  it("'pesos' de academia não é dinheiro", () => {
    expect(moneyIn("Temos mais de 100 pesos e halteres")).toEqual([]);
  });
  it("'isento' e 'sem taxa' contam como grátis", () => {
    expect(checkPrices("Matrícula isenta este mês!", ["- Plano mensal: R$ 150,00"])).toEqual({ ok: false, problems: ["grátis"] });
    expect(checkPrices("Sem taxa de matrícula", ["Promoção: sem taxa de matrícula até sexta"])).toEqual({ ok: true });
  });
  it("resposta sem valor nenhum passa", () => {
    expect(checkPrices("Funcionamos de seg a sáb, das 6h às 22h.", [])).toEqual({ ok: true });
  });
  it("valor dito antes pela própria Naya na conversa passa", () => {
    expect(checkPrices("Isso, R$ 89,90 por mês.", ["Naya: o plano estudante é R$ 89,90"])).toEqual({ ok: true });
  });
});
