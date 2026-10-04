import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { toCsv } from "@/lib/csv";

// Planilhas: sempre com a sessão de quem baixa (as regras de acesso do banco separam as empresas), nunca com a chave secreta.
const ROUTES = ["src/app/c/[slug]/exportar/route.ts", "src/app/c/[slug]/exportar/contatos/route.ts", "src/app/c/[slug]/relatorios/exportar/route.ts"];

describe("planilhas", () => {
  it("usam a sessão de quem baixa, conferem a permissão e filtram pela empresa", () => {
    for (const f of ROUTES) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/supabase\/admin|createAdminClient/);
      expect(src, f).toMatch(/exportGate\(/); // confere a permissão da tela e a de exportar dados
      const queries = src.match(/\.from\("[a-z_]+"\)/g) ?? [];
      const filtered = src.match(/\.eq\("client_id", (client\.id|gate\.clientId)\)/g) ?? [];
      expect(filtered.length, f).toBeGreaterThanOrEqual(queries.length - (src.includes("exportGate(") ? 0 : 1)); // o porteiro já resolve a empresa pelo endereço
    }
  });
  it("não deixam texto virar fórmula no Excel", () => {
    expect(toCsv([["=HYPERLINK(\"x\")", "-5", "a;b"]])).toBe('\uFEFF"\'=HYPERLINK(""x"")";-5;"a;b"');
  });
});
