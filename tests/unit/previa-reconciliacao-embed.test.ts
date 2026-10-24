// Regressão do B4 (24/10/2026): a prévia da reconciliação falhava em produção ("Não foi possível calcular a prévia agora") porque automation_runs tem DUAS chaves
// estrangeiras para automations (automation_id_fkey e automation_id_fkey_tenant) e o PostgREST recusa o embed sem dica (PGRST201). Os testes de banco rodam SQL direto e
// não pegam isso; este guarda o texto da consulta e proíbe o embed ambíguo em qualquer lugar do código.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const raiz = process.cwd();
const arquivos = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? arquivos(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
});

describe("embed de automations a partir de automation_runs", () => {
  it("a prévia da reconciliação nomeia a chave estrangeira", () => {
    const src = readFileSync(join(raiz, "src", "lib", "module-reconcile-data.ts"), "utf8");
    expect(src).toContain("automations!automation_runs_automation_id_fkey!inner(");
    expect(src).not.toMatch(/automations!inner\(/);
  });
  it("nenhum arquivo do app embute automations sem dica (a tabela tem duas FKs para ela)", () => {
    const ruins = arquivos(join(raiz, "src")).filter((f) => /\.select\([^)]*automations(!inner)?\(/.test(readFileSync(f, "utf8").replace(/\n/g, " ")));
    expect(ruins).toEqual([]);
  });
});
