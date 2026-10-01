// Regras puras do resumo diário: hora local (nunca UTC nem fixa em São Paulo) e o "dia" de idempotência.
import { describe, expect, it } from "vitest";
import { isSummaryHour, localDay } from "@/lib/daily-summary-rules";

describe("isSummaryHour", () => {
  it("bate quando a hora local da empresa é exatamente a configurada", () => {
    expect(isSummaryHour(new Date("2026-10-01T11:00:00Z"), "America/Sao_Paulo", 8)).toBe(true); // 11h UTC = 8h em SP
  });
  it("não bate fora da hora configurada", () => {
    expect(isSummaryHour(new Date("2026-10-01T11:00:00Z"), "America/Sao_Paulo", 9)).toBe(false);
  });
  it("usa o fuso de CADA empresa, não um fixo: mesmo instante, empresas em fusos diferentes", () => {
    const instant = new Date("2026-10-01T11:00:00Z");
    expect(isSummaryHour(instant, "America/Sao_Paulo", 8)).toBe(true); // UTC-3: 8h
    expect(isSummaryHour(instant, "America/Noronha", 9)).toBe(true); // UTC-2: 9h
    expect(isSummaryHour(instant, "Europe/Lisbon", 12)).toBe(true); // UTC+1 (horário de verão europeu em outubro): 12h
  });
});

describe("localDay", () => {
  it("usa o dia de calendário no fuso da empresa, não em UTC", () => {
    // 01h UTC já é dia anterior em São Paulo (UTC-3) — virada de dia diferente de UTC.
    expect(localDay(new Date("2026-10-01T01:00:00Z"), "America/Sao_Paulo")).toBe("2026-09-30");
    expect(localDay(new Date("2026-10-01T01:00:00Z"), "UTC")).toBe("2026-10-01");
  });
});
