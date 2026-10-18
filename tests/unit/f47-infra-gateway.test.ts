// F47: compose do gateway versionado em infra/gateway. Guardas estáticas: nenhum segredo no repositório, imagens fixadas por digest, porta presa
// em 127.0.0.1, nomes de projeto/volumes preservados (mudá-los criaria volumes novos e esconderia o banco atual) e .env.example só com nomes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const compose = read("infra/gateway/docker-compose.yml");
const example = read("infra/gateway/.env.example");
const code = (text: string) => text.replace(/^\s*#.*$/gm, ""); // sem comentários de linha inteira
const lines = code(compose).split("\n");

describe("F47: infra/gateway/docker-compose.yml", () => {
  it("nenhum valor secreto no arquivo: PASSWORD, API_KEY, SECRET e TOKEN só vêm de ${VARIAVEL}", () => {
    const secretLines = lines.filter((l) => /(PASSWORD|API_KEY|SECRET|TOKEN)\s*:/i.test(l));
    expect(secretLines.length).toBeGreaterThan(0);
    for (const l of secretLines) expect(l, l).toMatch(/:\s*\$\{[A-Z_]+\}\s*$/);
    // a senha também aparece dentro da URL do banco: tem de ser a variável, nunca literal
    const uri = lines.find((l) => l.includes("DATABASE_CONNECTION_URI"))!;
    expect(uri).toContain("${POSTGRES_PASSWORD}");
    expect(uri).not.toMatch(/evo:(?!\$\{)[^@]+@/);
  });

  it("as variáveis do compose são exatamente as do .env.example (só nomes, sem valor)", () => {
    const used = [...new Set([...code(compose).matchAll(/\$\{([A-Z_]+)\}/g)].map((m) => m[1]))].sort();
    const declared = code(example).split("\n").filter((l) => l.trim()).map((l) => l.split("=")[0]).sort();
    expect(used).toEqual(["AUTHENTICATION_API_KEY", "POSTGRES_PASSWORD"]);
    expect(declared).toEqual(used);
    for (const l of code(example).split("\n").filter((x) => x.trim())) expect(l, l).toMatch(/^[A-Z_]+=$/);
  });

  it("toda imagem é fixada por digest sha256 (nada de latest nem tag solta)", () => {
    const images = lines.filter((l) => /^\s*image:/.test(l));
    expect(images).toHaveLength(3);
    for (const l of images) expect(l, l).toMatch(/image:\s*\S+@sha256:[0-9a-f]{64}\s*$/);
    expect(compose).toContain("evoapicloud/evolution-api:v2.3.7@sha256:");
  });

  it("a única porta publicada é a 8080, presa em 127.0.0.1 (o gateway nunca é aberto à internet)", () => {
    const ports = lines.filter((l) => /^\s*-\s*"?\d+:\d+|^\s*-\s*"?[\d.]+:\d+:\d+/.test(l));
    expect(ports.map((l) => l.trim())).toEqual(['- "127.0.0.1:8080:8080"']);
    expect(compose).not.toMatch(/0\.0\.0\.0|network_mode:\s*host/);
  });

  it("preserva nome do projeto, rede e volumes do compose que já rodava (mudar criaria volumes novos)", () => {
    expect(lines.some((l) => /^name:\s*naya-ensaio\s*$/.test(l))).toBe(true);
    for (const v of ["pgdata", "redisdata", "evoinstances"]) expect(compose).toMatch(new RegExp(`^  ${v}: \\{\\}`, "m"));
    expect(compose).toMatch(/^  ensaio: \{\}/m);
  });

  it("a arquitetura de dados documentada: sessão no Postgres, Redis só cache, mensagens quase não gravadas", () => {
    expect(compose).toContain('CACHE_REDIS_SAVE_INSTANCES: "false"');
    expect(compose).toContain('DATABASE_SAVE_DATA_INSTANCE: "true"');
    for (const k of ["NEW_MESSAGE", "MESSAGE_UPDATE", "CONTACTS", "CHATS", "HISTORIC", "LABELS"]) {
      expect(compose, k).toMatch(new RegExp(`DATABASE_SAVE_\\w*${k}: "false"`));
    }
  });
});

describe("F47: o .env real nunca entra no repositório", () => {
  const gitignore = read(".gitignore");
  it(".gitignore ignora .env* e só libera os modelos .example", () => {
    expect(gitignore).toMatch(/^\.env\*$/m);
    expect(gitignore).toMatch(/^!\.env\.example$/m);
  });
  it("o .env.example não traz nenhum valor (nem exemplo de chave)", () => {
    expect(code(example)).not.toMatch(/=[ \t]*\S/);
  });
});
