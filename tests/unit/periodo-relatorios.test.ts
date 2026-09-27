import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportPeriod } from "@/lib/reports";

// "Hoje" fixo: 25/09/2026, meio-dia em São Paulo.
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-25T12:00:00-03:00")); });
afterEach(() => vi.useRealTimers());

describe("Período dos relatórios", () => {
  it("este mês compara com o mesmo trecho do mês passado", () => {
    const p = reportPeriod({});
    expect([p.key, p.de, p.ate, p.days]).toEqual(["mes", "2026-09-01", "2026-09-25", 25]);
    expect(p.prevFrom.slice(0, 10)).toBe("2026-08-01");
    expect(p.prevLabel).toBe("01/08/2026 a 25/08/2026");
  });
  it("mês passado, 3 meses e este ano", () => {
    expect([reportPeriod({ periodo: "mes_passado" }).de, reportPeriod({ periodo: "mes_passado" }).ate]).toEqual(["2026-08-01", "2026-08-31"]);
    expect(reportPeriod({ periodo: "3m" }).de).toBe("2026-07-01");
    const ano = reportPeriod({ periodo: "ano" });
    expect([ano.de, ano.prevLabel]).toEqual(["2026-01-01", "01/01/2025 a 25/09/2025"]);
  });
  it("datas escolhidas; datas inválidas voltam para este mês", () => {
    const p = reportPeriod({ periodo: "outro", de: "2026-02-10", ate: "2026-03-05" });
    expect([p.key, p.days, p.prevLabel]).toEqual(["outro", 24, "17/01/2026 a 09/02/2026"]);
    expect(reportPeriod({ periodo: "outro", de: "2026-05-01", ate: "2026-04-01" }).key).toBe("mes");
    expect(reportPeriod({ periodo: "outro", de: "x" }).key).toBe("mes");
  });
  it("o fim é exclusivo no horário de Brasília", () => {
    const p = reportPeriod({});
    expect(p.from).toBe("2026-09-01T03:00:00.000Z");
    expect(p.to).toBe("2026-09-26T03:00:00.000Z");
  });
});
