import { describe, expect, it } from "vitest";
import { addDaysISO, fromCsv } from "@/lib/csv";

describe("fromCsv (leitura de planilha enviada pela pessoa)", () => {
  it("lê CSV com ponto e vírgula (padrão do Excel em português) e tira o BOM", () => {
    expect(fromCsv("﻿Nome;Telefone\nMaria;11987654321\nJoão;11912345678")).toEqual([
      ["Nome", "Telefone"], ["Maria", "11987654321"], ["João", "11912345678"],
    ]);
  });
  it("lê CSV com vírgula quando a linha do título tem mais vírgulas do que ponto e vírgula", () => {
    expect(fromCsv("Nome,Telefone\nMaria,11987654321")).toEqual([["Nome", "Telefone"], ["Maria", "11987654321"]]);
  });
  it("entende campos entre aspas, com ponto e vírgula ou vírgula dentro do texto e aspas duplicadas", () => {
    expect(fromCsv('Nome;Etiquetas\n"Maria ""M."" Silva";"vip, aniversariante"')).toEqual([
      ["Nome", "Etiquetas"], ['Maria "M." Silva', "vip, aniversariante"],
    ]);
  });
  it("ignora linhas totalmente em branco (deixadas no meio da planilha)", () => {
    expect(fromCsv("Nome;Telefone\nMaria;11987654321\n\n;\nJoão;11912345678\n")).toEqual([
      ["Nome", "Telefone"], ["Maria", "11987654321"], ["João", "11912345678"],
    ]);
  });
});

describe("addDaysISO (validade em dias, contada no calendário de Brasília)", () => {
  it("às 22h em Brasília (já é o dia seguinte em UTC) conta a partir do dia de Brasília", () => {
    expect(addDaysISO(30, new Date("2026-10-13T22:00:00-03:00"))).toBe("2026-11-12");
    expect(addDaysISO(0, new Date("2026-10-13T23:59:00-03:00"))).toBe("2026-10-13");
  });
  it("de manhã e à tarde dá o mesmo resultado", () => {
    expect(addDaysISO(30, new Date("2026-10-13T08:00:00-03:00"))).toBe("2026-11-12");
    expect(addDaysISO(30, new Date("2026-10-13T15:00:00-03:00"))).toBe("2026-11-12");
  });
  it("vira mês, ano e ano bissexto", () => {
    expect(addDaysISO(1, new Date("2026-10-31T22:00:00-03:00"))).toBe("2026-11-01");
    expect(addDaysISO(10, new Date("2026-12-25T22:00:00-03:00"))).toBe("2027-01-04");
    expect(addDaysISO(1, new Date("2028-02-28T22:00:00-03:00"))).toBe("2028-02-29");
  });
});
