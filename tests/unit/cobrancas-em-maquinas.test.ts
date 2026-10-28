import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { AREAS } from "@/lib/nav-areas";

describe("Cobranças mora em Máquinas", () => {
  it("não aparece mais no menu de Marketing Digital", () => {
    const hrefs = AREAS.marketing.groups.flatMap((g) => g.items.map((i) => i.href));
    expect(hrefs).not.toContain("/campanhas/cobrancas");
  });
  it("o endereço antigo redireciona para Máquinas", () => {
    const cfg = readFileSync("next.config.ts", "utf8");
    expect(cfg).toContain('source: "/c/:slug/campanhas/cobrancas", destination: "/c/:slug/maquinas/cobrancas"');
  });
  it("a tela e as ações usam o endereço novo e o quadro de Máquinas leva até ela", () => {
    const dir = "src/app/c/[slug]/maquinas/";
    expect(readFileSync(dir + "cobrancas/actions.ts", "utf8")).toContain("/maquinas/cobrancas");
    expect(readFileSync(dir + "cobrancas/actions.ts", "utf8")).not.toContain("/campanhas/cobrancas");
    expect(readFileSync(dir + "page.tsx", "utf8")).toContain("/maquinas/cobrancas");
  });
});
