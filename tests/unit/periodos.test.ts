import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayStart, npsPeriod, panelPeriod, yesterday } from "@/lib/period";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-27T01:30:00Z")); }); // 26/09 às 22h30 em SP
afterEach(() => vi.useRealTimers());

describe("Períodos do painel no fuso de São Paulo", () => {
  it("o dia vira à meia-noite de Brasília, não à de Londres", () => {
    expect(dayStart(new Date()).toISOString()).toBe("2026-09-26T03:00:00.000Z");
  });
  it("hoje, ontem, 7 e 30 dias (início incluído, fim excluído)", () => {
    expect(panelPeriod("hoje")).toMatchObject({ from: "2026-09-26T03:00:00.000Z", to: "2026-09-27T03:00:00.000Z", compare: "ontem" });
    expect(panelPeriod("ontem")).toMatchObject({ from: "2026-09-25T03:00:00.000Z", to: "2026-09-26T03:00:00.000Z" });
    expect(panelPeriod("7d")).toMatchObject({ from: "2026-09-20T03:00:00.000Z", to: "2026-09-27T03:00:00.000Z" });
    expect(panelPeriod("30d").from).toBe("2026-08-28T03:00:00.000Z");
  });
  it("período desconhecido vira 30 dias; ontem do resumo diário (fuso padrão, São Paulo)", () => {
    expect(panelPeriod("xyz").key).toBe("30d");
    expect(yesterday()).toEqual({ from: "2026-09-25T03:00:00.000Z", to: "2026-09-26T03:00:00.000Z" });
  });

  it("dayStart/yesterday respeitam o fuso de CADA empresa quando informado (não fica preso a São Paulo)", () => {
    // Mesmo instante ("agora" = 2026-09-27T01:30:00Z), fuso diferente: a virada de dia acontece noutra hora UTC.
    expect(dayStart(new Date(), 0, "UTC").toISOString()).toBe("2026-09-27T00:00:00.000Z");
    expect(yesterday(new Date(), "UTC")).toEqual({ from: "2026-09-26T00:00:00.000Z", to: "2026-09-27T00:00:00.000Z" });
  });
});

import { formatDuration } from "@/lib/format";
describe("Duração", () => {
  it("segundos, minutos e horas", () => {
    expect(formatDuration(20)).toBe("20 s");
    expect(formatDuration(684)).toBe("11 min");
    expect(formatDuration(3900)).toBe("1 h 05 min");
    expect(formatDuration(null)).toBe("—");
  });
});

describe("npsPeriod (filtro da Visão geral do NPS)", () => {
  const now = new Date("2026-10-02T15:00:00-03:00");
  const r = (key: string, custom = {}) => { const p = npsPeriod(key, custom, now); return [p.key, p.from, p.to]; };
  it("cada opção vira o intervalo certo em São Paulo", () => {
    expect(r("7d")).toEqual(["7d", "2026-09-26T03:00:00.000Z", "2026-10-03T03:00:00.000Z"]);
    expect(r("30d")).toEqual(["30d", "2026-09-03T03:00:00.000Z", "2026-10-03T03:00:00.000Z"]);
    expect(r("mes")).toEqual(["mes", "2026-10-01T03:00:00.000Z", "2026-10-03T03:00:00.000Z"]);
    expect(r("mes_anterior")).toEqual(["mes_anterior", "2026-09-01T03:00:00.000Z", "2026-10-01T03:00:00.000Z"]);
    expect(r("3m")).toEqual(["3m", "2026-07-03T03:00:00.000Z", "2026-10-03T03:00:00.000Z"]);
    expect(r("6m")).toEqual(["6m", "2026-04-03T03:00:00.000Z", "2026-10-03T03:00:00.000Z"]);
    expect(r("12m")).toEqual(["12m", "2025-10-03T03:00:00.000Z", "2026-10-03T03:00:00.000Z"]);
    expect(r("ano_anterior")).toEqual(["ano_anterior", "2025-01-01T03:00:00.000Z", "2026-01-01T03:00:00.000Z"]);
  });
  it("customizado inclui os dois dias; sem datas válidas cai em 30 dias", () => {
    expect(r("custom", { de: "2026-08-10", ate: "2026-08-20" })).toEqual(["custom", "2026-08-10T03:00:00.000Z", "2026-08-21T03:00:00.000Z"]);
    expect(r("custom", { de: "2026-08-20", ate: "2026-08-10" })).toEqual(["custom", "2026-08-10T03:00:00.000Z", "2026-08-21T03:00:00.000Z"]);
    expect(r("custom", { de: "x" })[0]).toBe("30d");
    expect(r("qualquer")[0]).toBe("30d");
  });
});
