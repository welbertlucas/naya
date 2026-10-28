// R1 (docs/DESENHO_RADAR_CAMPANHAS.md): o passo 3 da campanha só escolhe o público; quem monta é o Radar, e o filtro novo volta escolhido na campanha.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const page = src("src/app/c/[slug]/campanhas/criador/[id]/page.tsx");

describe("R1: passo 3 da campanha", () => {
  it("não tem mais o formulário 'Criar um público agora'; leva ao Radar com a campanha", () => {
    expect(page).not.toContain("Criar um público agora");
    expect(page).not.toContain('value="novo"');
    expect(page).toContain("Criar um filtro no Radar");
    expect(page).toContain("/radar?campanha=${id}#novo-filtro");
  });
  it("ainda escolhe lista pronta, filtro salvo, etiquetas e todos os contatos", () => {
    for (const t of ['value="lista"', 'value="filtro"', 'value="etiquetas"', 'value="todos"']) expect(page, t).toContain(t);
  });
  it("campanha que já usa público 'criado agora' mostra as condições", () => {
    expect(page).toContain('audience?.type === "novo"');
    expect(page).toContain("Público criado nesta campanha");
  });
  it("o servidor recusa criar outro público 'novo'", () => {
    const a = src("src/app/c/[slug]/campanhas/criador/actions.ts");
    const fn = a.slice(a.indexOf("export async function saveAudience"), a.indexOf("// Passo 4"));
    expect(fn).toContain('if (audience.type === "novo") go(');
  });
});

describe("R1: filtro criado no Radar para uma campanha", () => {
  it("o Radar abre o formulário e leva o id da campanha; só um id válido passa", () => {
    const radar = src("src/app/c/[slug]/radar/page.tsx");
    expect(radar).toContain('id="novo-filtro" open={!!campaignId}');
    expect(radar).toContain('<input type="hidden" name="campanha" value={campaignId} />');
    expect(radar).toContain('/^[0-9a-f-]{36}$/.test(get("campanha") ?? "")');
  });
  it("saveFilter escolhe o filtro na campanha do mesmo cliente, ainda em rascunho, e volta ao passo 3; senão cai no Radar", () => {
    const a = src("src/app/c/[slug]/actions.ts");
    const fn = a.slice(a.indexOf("export async function saveFilter"), a.indexOf("export async function deleteFilter"));
    expect(fn).toContain('audience: { type: "filtro", filter_id: data[0].id }');
    expect(fn).toContain('.eq("id", campaignId).eq("client_id", client.id).eq("status", "rascunho")');
    expect(fn).toContain("?passo=3");
    expect(fn).toContain("if (chosen?.length)");
    expect(fn).toContain('`radar?filtro=${data[0].id}`');
  });
});
