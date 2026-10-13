import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Títulos da pesquisa pública usam a fonte de título da página (--b-font-h: a do kit da marca ou, sem kit, a de títulos do painel), como /agendar e /indicacao.
const src = (p: string) => readFileSync(p, "utf8");

describe("pesquisa pública: fonte dos títulos", () => {
  it("/pesquisa: os dois h1 usam --b-font-h", () => {
    const h1 = src("src/app/pesquisa/[token]/page.tsx").match(/<h1[^>]*>/g) ?? [];
    expect(h1).toHaveLength(2);
    for (const t of h1) expect(t).toContain("var(--b-font-h)");
  });
  it("assistente de perguntas: o texto da pergunta (legend e rótulo) usa --b-font-h", () => {
    const s = src("src/components/survey-wizard.tsx");
    for (const re of [/<legend[^>]*>/g, /<span className="text-xl font-bold[^>]*>/g]) {
      const tags = s.match(re) ?? [];
      expect(tags.length).toBeGreaterThan(0);
      for (const t of tags) expect(t).toContain("var(--b-font-h)");
    }
  });
});
