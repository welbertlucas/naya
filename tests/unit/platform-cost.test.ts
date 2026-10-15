import { describe, expect, it } from "vitest";
import { embeddingCostMicros, PLATFORM_PRICES, speechCostMicros, translationCostMicros } from "@/lib/platform-cost";

describe("custo estimado da plataforma (F22)", () => {
  it("preço por milhão vira milionésimos de dólar por unidade", () => {
    expect(embeddingCostMicros(1_000_000)).toBe(200_000); // US$ 0,20
    expect(speechCostMicros(1_000_000)).toBe(15_000_000); // US$ 15
    expect(translationCostMicros(1_000_000)).toBe(10_000_000); // US$ 10
  });
  it("uma resposta típica custa frações de centavo e arredonda para inteiro", () => {
    expect(speechCostMicros(300)).toBe(4500);
    expect(translationCostMicros(120)).toBe(1200);
    expect(embeddingCostMicros(7)).toBe(1); // 1,4 → 1
    expect(Number.isInteger(embeddingCostMicros(13))).toBe(true);
  });
  it("sem quantidade válida o custo é zero (nunca negativo nem NaN)", () => {
    for (const bad of [0, -5, NaN, Infinity]) {
      expect(embeddingCostMicros(bad)).toBe(0);
      expect(speechCostMicros(bad)).toBe(0);
      expect(translationCostMicros(bad)).toBe(0);
    }
  });
  it("preços ficam num lugar só", () => {
    expect(Object.keys(PLATFORM_PRICES).sort()).toEqual(["embeddingPerMTokens", "speechPerMChars", "sttPerHour", "translatePerMChars"]);
  });
});
