import { describe, expect, it } from "vitest";
import { csvCell, csvMoney, toCsv } from "@/lib/csv";

describe("Planilhas", () => {
  it("texto que parece fórmula vira texto; números negativos continuam números", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("@nome")).toBe("'@nome");
    expect(csvCell("-12,50")).toBe("-12,50");
  });
  it("ponto e vírgula e aspas ficam protegidos; dinheiro com vírgula", () => {
    expect(csvCell("a;b")).toBe("\"a;b\"");
    expect(csvMoney(1234.5)).toBe("1234,50");
    expect(csvMoney(null)).toBe("");
    expect(toCsv([["A", "B"], [1, 2]])).toBe("﻿A;B\r\n1;2");
  });
});
