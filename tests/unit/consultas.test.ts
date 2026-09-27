import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Com a trava entre empresas, cada ligação entre tabelas tem dois caminhos no banco.
// Toda consulta que junta tabelas precisa dizer qual usar (tabela!nome_da_ligacao), senão a tela quebra.
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

describe("Consultas do painel", () => {
  it("toda tabela ligada numa consulta diz qual ligação usar", () => {
    const bad: string[] = [];
    for (const f of files("src")) {
      for (const m of readFileSync(f, "utf8").matchAll(/\.select\("([^"]*)"/g)) {
        for (const e of m[1].matchAll(/(?:^|[\s,])([a-z_:]+)\(/g)) if (!e[1].includes(":")) bad.push(`${f}: ${e[1]}(`);
        for (const e of m[1].matchAll(/:([a-z_]+)(!inner)?\(/g)) bad.push(`${f}: ${e[1]} sem ligação`);
      }
    }
    expect(bad).toEqual([]);
  });
});
