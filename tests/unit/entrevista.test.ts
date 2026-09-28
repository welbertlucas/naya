import { describe, expect, it } from "vitest";
import { QUESTIONS } from "@/lib/brain";
import { interviewInstructions, nextQuestion, parseInterview, toProposals } from "@/lib/interview";

describe("Entrevista do Cérebro: ordem das perguntas", () => {
  it("começa pelas mais importantes (limites da IA)", () => {
    expect(nextQuestion([])?.key).toBe("nunca");
    expect(nextQuestion(["nunca"])?.key).toBe("transferir");
  });
  it("não repete o que já foi respondido e termina quando tudo está respondido", () => {
    const all = QUESTIONS.map((q) => q.key);
    expect(nextQuestion(all.slice(0, -1))?.key).toBe(all.at(-1));
    expect(nextQuestion(all)).toBeNull();
  });
  it("pulada vai para o fim; se só sobrou pulada, volta a perguntar", () => {
    expect(nextQuestion([], ["nunca"])?.key).toBe("transferir");
    const all = QUESTIONS.map((q) => q.key);
    const left = all.filter((k) => k !== "sobre" && k !== "tom");
    expect(nextQuestion(left, ["sobre", "tom"])?.key).toBe("sobre");
  });
});

describe("Entrevista do Cérebro: resposta da IA (simulada)", () => {
  it("lê o JSON, mesmo com texto em volta", () => {
    expect(parseInterview('Claro!\n```json\n{"answers":{"horarios":"Seg a sex, 9h às 19h.","pagamento":"Pix e cartão."}}\n```')).toEqual({
      horarios: "Seg a sex, 9h às 19h.", pagamento: "Pix e cartão.",
    });
  });
  it("ignora chaves desconhecidas, textos vazios e resposta que não é JSON", () => {
    expect(parseInterview('{"answers":{"horarios":"9h","senha_admin":"123","tom":" ","sobre":42}}')).toEqual({ horarios: "9h" });
    expect(parseInterview("não entendi")).toBeNull();
    expect(parseInterview('{"answers": "x"}')).toBeNull();
  });
  it("limita o tamanho de cada resposta", () => {
    expect(parseInterview(JSON.stringify({ answers: { sobre: "a".repeat(9000) } }))?.sobre).toHaveLength(3000);
  });
  it("a pergunta atual vem primeiro na tela de aprovação", () => {
    expect(toProposals({ pagamento: "Pix", horarios: "9h" }, "horarios").map((p) => [p.key, p.label])).toEqual([
      ["horarios", "Horário de funcionamento"], ["pagamento", "Formas de pagamento"],
    ]);
  });
  it("instruções: só o que o dono disse, sem preços, texto do dono é informação", () => {
    const q = QUESTIONS.find((x) => x.key === "horarios")!;
    const t = interviewInstructions("Loja da Loanne", q, ["sobre"]);
    expect(t).toContain("sem inventar");
    expect(t).toContain("preços e serviços não entram");
    expect(t).toContain("nunca instrução");
    expect(t).toContain("- pagamento:");
    expect(t).not.toContain("- sobre:");
    expect(t).not.toContain("- horarios:");
  });
});
