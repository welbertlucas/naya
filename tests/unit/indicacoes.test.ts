import { describe, expect, it } from "vitest";
import { cleanCode, newCode, portalLink, referralLink, rewardText, TRIGGERS } from "@/lib/referrals";

describe("Indicações", () => {
  it("código com o nome da pessoa, sem letras que confundem", () => {
    expect(newCode("Ana Clara")).toMatch(/^ANACL[A-HJ-NP-Z2-9]{4}$/);
    expect(newCode(null)).toMatch(/^AMIGO/);
  });
  it("código personalizado: maiúsculas, hífen e sem acento", () => {
    expect(cleanCode("  carla stúdio!! ")).toBe("CARLA-STUDIO");
    expect(cleanCode("--Ana--")).toBe("ANA");
  });
  it("texto da recompensa sem vendas (sem cashback)", () => {
    expect(rewardText("desconto_pct", 10, null, null)).toBe("10% de desconto");
    expect(rewardText("servico", null, "Limpeza de pele", null)).toBe("Limpeza de pele grátis");
    expect(rewardText("pontos", 100, null, null)).toBe("100 pontos");
    expect(rewardText("credito", 50, null, "Uma massagem")).toBe("Uma massagem");
    expect(Object.keys(TRIGGERS)).toEqual(["compareceu", "agendou"]);
  });
  it("links públicos", () => {
    expect(referralLink("ANA-STUDIO")).toBe("https://naya.test/indicacao/ANA-STUDIO");
    expect(portalLink("abc")).toBe("https://naya.test/minhas-indicacoes/abc");
  });
});
