import { describe, expect, it } from "vitest";
import { bestItemOf, type BrainHit } from "@/lib/brain-search";

// Prova de 05/12/2026: "Vocês garantem o resultado?" recebeu como resposta a regra interna
// "Nunca usar “garantido”…" (item de tom de voz). Instruções para a IA nunca podem virar resposta direta.
const hit = (item_id: string, title: string, answer: string, similarity: number): BrainHit => ({
  chunk_id: Math.round(similarity * 1000), item_id, document_id: null, title, content: `${title}: ${answer}`,
  keyword_rank: null, semantic_rank: 1, similarity, score: similarity,
});

describe("resposta direta por significado: instruções para a IA ficam de fora", () => {
  const hits = [
    hit("voz", "Palavras e promessas proibidas", "Nunca usar “garantido”, “milagre” ou falar de outros estúdios.", 0.91),
    hit("faq", "Vocês têm avaliação?", "Sim, a avaliação é gratuita.", 0.8),
    hit("outro", "Formas de pagamento", "Pix e cartão.", 0.6),
  ];
  it("sem filtro, o item mais parecido venceria (o comportamento que vazou a regra)", () => {
    expect(bestItemOf(hits)?.title).toBe("Palavras e promessas proibidas");
  });
  it("com os ids das instruções, a regra nunca é escolhida e a vantagem é contada só entre respostas", () => {
    const b = bestItemOf(hits, ["voz"]);
    expect(b?.title).toBe("Vocês têm avaliação?");
    expect(b?.answer).toBe("Sim, a avaliação é gratuita.");
    expect(b?.margin).toBeCloseTo(0.2);
  });
  it("só instruções encontradas: nenhuma resposta direta", () => {
    expect(bestItemOf([hits[0]], ["voz"])).toBeUndefined();
  });
});
