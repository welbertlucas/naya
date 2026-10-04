// Trava por leitura do código: todo cadastro de contato passa por resolveContact (identidade única). Quem criar um fluxo novo e gravar direto em
// `contacts` faz este teste falhar — assim a regra "telefone = um contato" não depende de lembrar.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(process.cwd(), "src");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : []; });
}
const all = files(SRC).map((p) => ({ path: relative(SRC, p).replaceAll("\\", "/"), text: readFileSync(p, "utf8") }));

describe("Identidade única de contato", () => {
  it("só lib/contact-resolve.ts cria linhas em contacts", () => {
    const creators = all.filter((f) => /["'`]contacts["'`]\s*\)\s*\.(insert|upsert)\s*\(/.test(f.text)).map((f) => f.path);
    expect(creators).toEqual(["lib/contact-resolve.ts"]);
  });
  it("os pontos de entrada conhecidos usam resolveContact", () => {
    const must = ["lib/core.ts", "lib/site-lead.ts", "lib/lead.ts", "app/agendar/[slug]/actions.ts", "app/indicacao/[code]/actions.ts", "app/c/[slug]/actions.ts"];
    const missing = must.filter((p) => !/resolveContact/.test(all.find((f) => f.path === p)?.text ?? ""));
    expect(missing).toEqual([]);
  });
  it("ninguém funde ou apaga contatos fora da fusão segura do banco", () => {
    const bad = all.filter((f) => /["'`]contacts["'`]\s*\)\s*\.delete\s*\(/.test(f.text) && f.path !== "lib/contact-resolve.ts").map((f) => f.path);
    expect(bad).toEqual([]);
  });
});
