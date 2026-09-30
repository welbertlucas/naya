import { describe, expect, it } from "vitest";
import { fromCsv } from "@/lib/csv";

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
