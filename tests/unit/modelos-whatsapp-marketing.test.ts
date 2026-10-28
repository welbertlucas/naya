// R4 (docs/DESENHO_RADAR_CAMPANHAS.md): "Modelos de mensagem" saem do Radar e viram "Modelos do WhatsApp" em Marketing Digital.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AREAS } from "@/lib/nav-areas";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const labels = (k: keyof typeof AREAS) => AREAS[k].groups.flatMap((g) => g.items).map((i) => i.label);

describe("R4: Modelos do WhatsApp", () => {
  it("o menu: sai do Radar e entra em Marketing Digital, logo depois de Textos e copys", () => {
    expect(labels("radar")).not.toContain("Modelos de mensagem");
    const m = labels("marketing");
    expect(m[m.indexOf("Textos e copys") + 1]).toBe("Modelos do WhatsApp");
    expect(AREAS.marketing.groups.flatMap((g) => g.items).find((i) => i.label === "Modelos do WhatsApp")?.href).toBe("/campanhas/modelos");
  });
  it("a busca do menu aponta para o lugar novo e nenhum caminho aponta para o antigo", () => {
    const nav = src("src/components/client-nav.tsx");
    expect(nav).toContain('href: "/campanhas/modelos", label: "Modelos do WhatsApp", parent: "Marketing Digital"');
    expect(nav).not.toContain("aba=modelos");
    expect(src("src/lib/nav-areas.ts")).not.toContain("aba=modelos");
  });
  it("o endereço antigo (/radar?aba=modelos) leva para o novo", () => {
    expect(src("src/app/c/[slug]/radar/page.tsx")).toContain('if (tab === "modelos") redirect(`/c/${slug}/campanhas/modelos`)');
  });
  it("salvar e excluir voltam para a tela nova; a permissão das ações continua a do Radar (a regra do banco não mudou)", () => {
    const a = src("src/app/c/[slug]/actions.ts");
    const fn = a.slice(a.indexOf("export async function saveTemplate"), a.indexOf("// Cadastro manual de um lead"));
    expect(fn).not.toContain("radar?aba=modelos");
    expect(fn.match(/"campanhas\/modelos"/g)).toHaveLength(3);
    expect(fn.match(/formContext\(form, "radar"\)/g)).toHaveLength(2);
  });
  it("a tela explica a diferença para Textos e copys e só deixa editar quem tem o Radar", () => {
    const page = src("src/app/c/[slug]/campanhas/modelos/page.tsx");
    expect(page).toContain('canEdit={hasPerm(perms, "radar")}');
    const c = src("src/components/whatsapp-templates.tsx");
    expect(c).toContain("o texto que a Meta precisa aprovar");
    expect(c).toContain("/campanhas/legendas");
    expect(c).toContain("{canEdit && (");
    expect(c).toContain("{canEdit && <details>");
    expect(src("src/app/c/[slug]/campanhas/legendas/page.tsx")).toContain("/campanhas/modelos");
  });
});
