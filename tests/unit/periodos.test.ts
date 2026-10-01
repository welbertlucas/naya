import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayStart, panelPeriod, yesterday } from "@/lib/period";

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
