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
  it("período desconhecido vira 30 dias; ontem do e-mail das 8h", () => {
    expect(panelPeriod("xyz").key).toBe("30d");
    expect(yesterday()).toEqual({ from: "2026-09-25T03:00:00.000Z", to: "2026-09-26T03:00:00.000Z" });
  });
});
