// Pizza do painel: cada fatia é um arco (sem tracejado). Cobre 1, 2 e poucas categorias, fatias minúsculas e soma 0.
import { describe, expect, it } from "vitest";
import { CHART_COLORS, pieArcs } from "@/components/charts";

const endOf = (path: string) => path.split("A ")[1].split(" ").slice(5, 7).map(Number);
const startOf = (path: string) => path.replace("M ", "").split(" A")[0].split(" ").map(Number);

describe("pieArcs", () => {
  it("uma única categoria vira anel inteiro (sem arco degenerado)", () => {
    const [a] = pieArcs([10]);
    expect(a.full).toBe(true);
    expect(a.path).toBeNull();
  });
  it("duas categorias: as frações somam 1 e a flag de arco grande vale só para fatia > 50%", () => {
    const arcs = pieArcs([75, 25]);
    expect(arcs.map((a) => a.fraction)).toEqual([0.75, 0.25]);
    expect(arcs[0].path).toMatch(/ A 60 60 0 1 1 /);
    expect(arcs[1].path).toMatch(/ A 60 60 0 0 1 /);
  });
  it("as fatias se encaixam: o fim de uma é o começo da próxima, e a última fecha no topo", () => {
    const arcs = pieArcs([44, 24, 10]);
    for (let i = 0; i < arcs.length - 1; i++) {
      const [ex, ey] = endOf(arcs[i].path!), [sx, sy] = startOf(arcs[i + 1].path!);
      expect(ex).toBeCloseTo(sx, 2);
      expect(ey).toBeCloseTo(sy, 2);
    }
    const [lx, ly] = endOf(arcs[2].path!), [fx, fy] = startOf(arcs[0].path!);
    expect(lx).toBeCloseTo(fx, 2);
    expect(ly).toBeCloseTo(fy, 2); // fecha onde começou (12 horas)
    expect(fx).toBeCloseTo(80, 2);
    expect(fy).toBeCloseTo(20, 2);
  });
  it("fatia minúscula continua sendo um arco válido; soma zero não quebra", () => {
    const arcs = pieArcs([999, 1]);
    expect(arcs[1].path).toMatch(/^M [\d.]+ [\d.]+ A 60 60 0 0 1 [\d.]+ [\d.]+$/);
    expect(pieArcs([0, 0]).every((a) => a.fraction === 0)).toBe(true);
  });
});

describe("Paleta dos gráficos", () => {
  it("só usa cores dos tokens do sistema (nada de roxo próprio)", () => {
    expect(CHART_COLORS.length).toBeGreaterThanOrEqual(8);
    for (const c of CHART_COLORS) expect(c).toMatch(/var\(--color-(icon|ok|warn|bad|accent)\)/);
    expect(CHART_COLORS.join(" ")).not.toMatch(/#/);
  });
});
