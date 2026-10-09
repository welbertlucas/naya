import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Mensagem longa ou URL sem espaço não pode estourar a bolha (o início ficava escondido à esquerda).
describe("tela Conversas: mensagens longas", () => {
  const page = readFileSync(join(process.cwd(), "src/app/c/[slug]/conversas/page.tsx"), "utf8");
  it("o item da mensagem pode encolher e a bolha quebra texto sem espaço", () => {
    expect(page).toContain("flex min-w-0 max-w-[75%] flex-col");
    expect(page).toContain("whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg");
  });
  it("nota interna e tradução também quebram texto longo", () => {
    expect(page).toContain("flex min-w-0 max-w-[85%] flex-col");
    expect(page).toContain('<p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{n.body}</p>');
    expect(page).toContain("whitespace-pre-wrap [overflow-wrap:anywhere] rounded-xl");
  });
});
