// F57 (3): nenhuma tela lê conversations.summary direto com a sessão da pessoa (a coluna não é legível pela API; a leitura é pela função
// conversation_summaries, que exige a permissão Conversas). O servidor (createAdminClient) pode continuar lendo.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const arquivos = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? arquivos(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
});

describe("F57: resumo da conversa", () => {
  it("nenhum select de conversations com a sessão pede a coluna summary", () => {
    const ruins: string[] = [];
    for (const f of arquivos(join(process.cwd(), "src"))) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/from\("conversations"\)\s*\.select\("([^"]*)"/g)) {
        if (!/\bsummary\b/.test(m[1])) continue;
        const antes = src.slice(Math.max(0, m.index! - 200), m.index!);
        if (!/createAdminClient\(\)\s*$|\bdb\s*$|admin\s*$/.test(antes.trimEnd().replace(/\.$/, "").replace(/\s+$/, ""))) ruins.push(`${f.replace(process.cwd() + "/", "")}: ${m[1].slice(0, 60)}`);
      }
    }
    expect(ruins).toEqual([]);
  });
  it("a tela de Conversas e a exportação usam a função", () => {
    for (const f of ["src/app/c/[slug]/conversas/page.tsx", "src/app/c/[slug]/exportar/route.ts"]) expect(readFileSync(join(process.cwd(), f), "utf8"), f).toContain('rpc("conversation_summaries"');
  });
});
