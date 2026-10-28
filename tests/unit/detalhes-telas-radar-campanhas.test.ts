// Acabamento depois de conferir as telas novas logado (28/10/2026): textos de Máquinas que ainda falavam de filtros e de aniversariantes, a faixa de seções do Marketing Digital e os
// passos da campanha por canal.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTOMATION_INFO, BOARD_LAYERS } from "@/lib/automacoes-board";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("textos de Máquinas depois do M2 e do M4", () => {
  it("o cabeçalho de E-mail Marketing fala do público do Radar, não de filtros próprios", () => {
    const text = BOARD_LAYERS.find((l) => l.key === "email_marketing")!.text;
    expect(text).toContain("público do Radar");
    expect(text).not.toContain("por filtros");
    expect(Object.keys(AUTOMATION_INFO).length).toBeGreaterThan(0);
  });
  it("o cartão 'Para um público' não dá mais 'aniversariantes' de exemplo (saiu no M4) e aponta Campanhas para envio único", () => {
    const page = src("src/app/c/[slug]/maquinas/page.tsx");
    expect(page).not.toContain("aniversariantes, clientes novos");
    expect(page).toContain("Para enviar uma vez só, use Campanhas.");
    expect(page).toContain('"Ex.: clientes novos, quem tem uma etiqueta."');
  });
});

describe("faixa de seções do Marketing Digital", () => {
  it("a aba atual é trazida para a vista quando a faixa rola de lado (sem rolar a página)", () => {
    const nav = src("src/components/area-nav.tsx");
    expect(nav).toContain('scrollIntoView({ inline: "nearest", block: "nearest" })');
    expect(nav).toContain("useEffect(() => { if (active)");
  });
});

describe("passos da campanha por canal", () => {
  const page = src("src/app/c/[slug]/campanhas/criador/page.tsx");
  it("a lista mostra 4 passos para WhatsApp e 3 para E-mail (sem arte), trocando pelo canal escolhido, sem JavaScript", () => {
    expect(page).toContain('const EMAIL_STEPS = ["Template do e-mail", "Para quem", "Disparo"];');
    expect(page).toContain('data-passos="whatsapp"');
    expect(page).toContain('data-passos="email"');
    expect(page).toContain("group-has-[input[value=email]:checked]/canal:hidden");
    expect(page).toContain("group-has-[input[value=email]:checked]/canal:grid");
    expect(page).toContain('<div className="group/canal">');
  });
  it("os passos de e-mail da lista são os mesmos do criador", () => {
    const wizard = src("src/app/c/[slug]/campanhas/criador/[id]/page.tsx");
    expect(wizard).toContain('[[1, "Template do e-mail"], [3, "Para quem"], [4, "Disparo"]]');
  });
});
