// F27: produção só recebe commit da main depois do CI verde. Verificação estática do workflow e do vercel.json (sem rede, sem Vercel) e execução, num repositório
// temporário, do comando que decide se o commit ainda é o mais novo.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const wf = readFileSync(join(root, ".github/workflows/testes.yml"), "utf8");
const vercel = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8"));
// Cada job começa em "  nome:" (2 espaços) dentro de "jobs:".
const jobs = (() => {
  const body = wf.slice(wf.indexOf("\njobs:\n") + 7);
  const out: Record<string, string> = {};
  for (const part of body.split(/\n(?=  [a-z][a-z-]*:\n)/)) out[part.trim().split(":")[0]] = part.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n"); // sem comentários: valem só os comandos
  return out;
})();
const deploy = jobs.deploy;

describe("vercel.json: deploy automático da main desligado", () => {
  it("git.deploymentEnabled.main é false e o resto da configuração fica", () => {
    expect(vercel.git).toEqual({ deploymentEnabled: { main: false } });
    expect(vercel.regions).toEqual(["gru1"]);
  });
  it("só a main: PRs continuam com preview pela Vercel", () => {
    expect(Object.keys(vercel.git.deploymentEnabled)).toEqual(["main"]);
  });
});

describe("testes.yml: o job de deploy", () => {
  it("existe, depende dos dois jobs de teste e só roda na main (push ou disparo manual)", () => {
    expect(Object.keys(jobs)).toEqual(["unit", "supabase", "deploy"]);
    expect(deploy).toMatch(/needs: \[unit, supabase\]/);
    expect(deploy).toMatch(/if: github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)/);
    expect(deploy).not.toContain("pull_request");
  });
  it("o disparo manual existe e não pula o job pesado dos testes (senão o deploy nunca rodaria)", () => {
    expect(wf).toMatch(/^  workflow_dispatch:/m);
    expect(jobs.supabase).toMatch(/if: github\.event_name != 'pull_request' \|\| github\.event\.pull_request\.draft == false/);
  });
  it("publica com a CLI da Vercel em versão FIXA, --prod, build na Vercel (sem vercel pull nem variáveis de produção no GitHub)", () => {
    expect(deploy).toMatch(/npx --yes vercel@\d+\.\d+\.\d+ deploy --prod --yes/);
    expect(deploy).not.toMatch(/vercel pull|vercel build|--prebuilt|vercel@latest|vercel deploy(?! )/);
  });
  it("os segredos só existem como env dos passos que os usam, nunca no job inteiro, em run ou em echo", () => {
    const beforeSteps = deploy.slice(0, deploy.indexOf("    steps:"));
    expect(beforeSteps).not.toContain("secrets.");
    const withSecret = deploy.split("\n").filter((l) => l.includes("secrets."));
    expect(withSecret).toHaveLength(6); // 3 segredos x 2 passos (conferência e publicação)
    for (const l of withSecret) expect(l).toMatch(/^\s{10}VERCEL_(TOKEN|ORG_ID|PROJECT_ID): \$\{\{ secrets\.VERCEL_(TOKEN|ORG_ID|PROJECT_ID) \}\}$/);
    expect(deploy).not.toMatch(/echo[^\n]*(VERCEL_TOKEN|secrets\.)/);
  });
  it("sem os segredos, falha cedo com mensagem clara (não deixa a produção parada em silêncio)", () => {
    expect(deploy).toMatch(/for v in VERCEL_TOKEN VERCEL_ORG_ID VERCEL_PROJECT_ID/);
    expect(deploy).toContain("::error::Falta o segredo");
    expect(deploy).toContain("exit 1");
  });
  it("um deploy de cada vez, sem cancelar o que está em andamento", () => {
    expect(deploy).toMatch(/concurrency:\n\s+group: deploy-producao\n\s+cancel-in-progress: false/);
  });
  it("só publica o commit mais novo: o passo de checagem vem antes e controla a publicação", () => {
    expect(deploy.indexOf("id: latest")).toBeGreaterThan(-1);
    expect(deploy.indexOf("id: latest")).toBeLessThan(deploy.indexOf("Publicar em produção\n"));
    expect(deploy).toMatch(/Publicar em produção\n\s+if: steps\.latest\.outputs\.stale != 'true'/);
    expect(deploy).toMatch(/fetch-depth: 0/);
  });
  it("as permissões continuam mínimas e os jobs de teste não publicam nada", () => {
    expect(wf).toMatch(/^permissions:\n  contents: read/m);
    expect(jobs.unit).not.toMatch(/vercel/i);
    expect(jobs.supabase).not.toMatch(/vercel/i);
  });
});

describe("a checagem de 'commit mais novo' (comando real do workflow, num repositório temporário)", () => {
  const cmd = deploy.match(/newer="\$\((git diff[^\n]+)\)"/)![1];
  const git = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8" }).trim();
  const commit = (dir: string, file: string, text: string, msg: string) => {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
    git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", msg);
    return git(dir, "rev-parse", "HEAD");
  };
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), "f27-"));
    git(dir, "init", "-q", "-b", "main");
    const base = commit(dir, "src/a.ts", "1", "base");
    return { dir, base };
  };
  // Roda o comando do workflow com origin/main apontando para o HEAD do repositório temporário.
  const newer = (dir: string, sha: string) => {
    git(dir, "update-ref", "refs/remotes/origin/main", git(dir, "rev-parse", "HEAD"));
    return execFileSync("bash", ["-ec", `GITHUB_SHA=${sha}; newer="$(${cmd})"; if [ -n "$newer" ]; then echo stale; else echo ok; fi`], { cwd: dir, encoding: "utf8" }).trim();
  };
  it("o comando extraído é o git diff do workflow", () => {
    expect(cmd).toContain('git diff --name-only "$GITHUB_SHA" origin/main');
  });
  it("commit é o HEAD da main: pode publicar", () => {
    const { dir, base } = setup();
    try { expect(newer(dir, base)).toBe("ok"); } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("a main só ganhou documentação depois (docs/ e *.md): ainda pode publicar", () => {
    const { dir, base } = setup();
    try {
      commit(dir, "docs/FALTA.md", "x", "docs");
      commit(dir, "README.md", "y", "readme");
      expect(newer(dir, base)).toBe("ok");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("a main ganhou código depois: este commit é velho e não publica (o mais novo publica)", () => {
    const { dir, base } = setup();
    try {
      commit(dir, "src/b.ts", "2", "codigo novo");
      expect(newer(dir, base)).toBe("stale");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("mudança em arquivo de workflow ou configuração também conta como código", () => {
    const { dir, base } = setup();
    try {
      commit(dir, "vercel.json", "{}", "cfg");
      expect(newer(dir, base)).toBe("stale");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
