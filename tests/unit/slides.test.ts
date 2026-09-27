import { describe, expect, it } from "vitest";
import { cleanSlides, mergeEditable, pickSections, type ReportDoc, toSlides } from "@/lib/report-builder";

const doc: ReportDoc = {
  title: "Relatório", client: "Clínica Lume", unit: null, period: "01/09 a 25/09", compare: "agosto", generatedAt: "", notes: "Obs",
  blocks: [
    { key: "resumo", title: "Resumo", charts: [], kpis: [{ label: "Faturamento", value: "R$ 13.500", delta: 0.25 }], insights: ["subiu"] },
    { key: "sugestoes", title: "Sugestões", kpis: [], charts: [], insights: [], groups: [1, 2, 3, 4, 5].map((n) => ({ title: `G${n}`, items: ["x"] })) },
    { key: "nps", title: "NPS", charts: [], kpis: [{ label: "NPS", value: "50", delta: null }], insights: [] },
  ],
};

describe("Slides da apresentação", () => {
  it("capa primeiro e as sugestões do Cérebro num slide só, no fim", () => {
    const kinds = toSlides(doc).map((s) => s.kind);
    expect(kinds[0]).toBe("cover");
    expect(kinds.at(-1)).toBe("tips");
    expect(kinds.filter((k) => k === "tips")).toHaveLength(1);
    expect(kinds.at(-2)).toBe("next");
  });
  it("só a capa e os próximos passos mudam; números e sugestões ficam travados", () => {
    const stored = toSlides(doc);
    const edited = JSON.parse(JSON.stringify(stored));
    edited[0].title = "Reunião de setembro";
    edited.find((s: { kind: string }) => s.kind === "next").items = ["Aumentar verba"];
    edited.find((s: { kind: string }) => s.kind === "kpis").kpis[0].value = "R$ 999.999";
    edited.at(-1).title = "HACK";
    const merged = mergeEditable(stored, cleanSlides(edited)!);
    expect(merged[0]).toMatchObject({ title: "Reunião de setembro" });
    expect(merged.find((s) => s.kind === "next")).toMatchObject({ items: ["Aumentar verba"] });
    expect(merged.find((s) => s.kind === "kpis")).toMatchObject({ kpis: [{ value: "R$ 13.500" }] });
    expect(merged.at(-1)).toEqual(stored.at(-1));
  });
  it("recusa slides em formato estranho", () => {
    expect(cleanSlides([{ kind: "hack" }])).toBeNull();
    expect(cleanSlides("x")).toBeNull();
    expect(cleanSlides(Array.from({ length: 61 }, () => ({ kind: "text" })))).toBeNull();
  });
  it("seções do pedido ou do modelo", () => {
    expect(pickSections({ secoes: "agenda,resumo" })).toEqual(["resumo", "agenda"]);
    expect(pickSections({ secoes: "vendas,financeiro" })).toContain("resumo"); // seção que não existe no Naya: vale o modelo padrão
    expect(pickSections({ modelo: "marketing" })).toContain("anuncios");
    expect(pickSections({})).toContain("sugestoes");
  });
});
