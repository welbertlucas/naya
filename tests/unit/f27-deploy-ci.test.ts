// F27: produção só recebe commit da main depois do CI verde, nunca por cima de um commit mais novo, e só é considerada publicada depois de confirmada na Vercel.
// Verificação estática do workflow e do vercel.json (sem rede) e execução REAL dos três scripts (guarda, confirmação, registro) com `gh` simulado e um repositório Git temporário.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = process.cwd();
const wf = readFileSync(join(root, ".github/workflows/testes.yml"), "utf8");
const vercel = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8"));
const noComments = (t: string) => t.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n"); // valem só os comandos, não os comentários
// Cada job começa em "  nome:" (2 espaços) dentro de "jobs:".
const jobs = (() => {
  const body = wf.slice(wf.indexOf("\njobs:\n") + 7);
  const out: Record<string, string> = {};
  for (const part of body.split(/\n(?=  [a-z][a-z-]*:\n)/)) out[part.trim().split(":")[0]] = noComments(part);
  return out;
})();
const deploy = jobs.deploy;
const stepNames = [...deploy.matchAll(/^      - (?:name: (.+)|uses: (.+))$/gm)].map((m) => m[1] ?? m[2]);
const at = (re: RegExp) => deploy.search(re);

describe("vercel.json: deploy automático da main desligado", () => {
  it("git.deploymentEnabled.main é false, só a main, e o resto da configuração fica", () => {
    expect(vercel.git).toEqual({ deploymentEnabled: { main: false } });
    expect(vercel.regions).toEqual(["gru1"]);
  });
});

describe("testes.yml: concorrência", () => {
  const top = noComments(wf.slice(0, wf.indexOf("\njobs:\n")));
  it("PR: um grupo por PR, cancelando o antigo; fora de PR: um grupo por branch (ref), sem cancelar", () => {
    expect(top).toMatch(/group: testes-\$\{\{ github\.event_name == 'pull_request' && format\('pr-\{0\}', github\.event\.pull_request\.number\) \|\| github\.ref \}\}/);
    expect(top).toMatch(/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
    expect(top).not.toContain("github.sha"); // não é mais um grupo por commit
  });
  it("não promete fila FIFO: o comentário diz que só uma execução fica pendente e que a guarda é a segunda trava", () => {
    expect(wf).toContain("NÃO é uma fila FIFO garantida");
    expect(wf).toContain("scripts/f27-guarda-deploy.sh");
  });
});

describe("testes.yml: versões fixas no CI", () => {
  it("o Supabase CLI usa uma versão explícita (x.y.z), nunca 'latest'", () => {
    const cli = noComments(wf).match(/uses: supabase\/setup-cli@v1\n\s+with:\n\s+version: (\S+)/);
    expect(cli).not.toBeNull();
    expect(cli![1]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(cli![1]).not.toBe("latest");
  });
  it("nenhum workflow depende de 'latest' para ferramenta (só ubuntu-latest como runner)", () => {
    for (const f of ["testes.yml", "backup.yml"]) {
      const t = noComments(readFileSync(join(root, ".github/workflows", f), "utf8"));
      expect(t.replace(/ubuntu-latest/g, "")).not.toMatch(/\blatest\b/);
    }
  });
});

describe("testes.yml: o job de deploy", () => {
  it("existe, depende dos dois jobs de teste e só roda na main (push ou disparo manual)", () => {
    expect(Object.keys(jobs)).toEqual(["unit", "supabase", "deploy"]);
    expect(deploy).toMatch(/needs: \[unit, supabase\]/);
    expect(deploy).toMatch(/if: github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)/);
    expect(deploy).not.toContain("pull_request");
  });
  it("o disparo manual existe e o job pesado dos testes não é pulado nele (senão o deploy nunca rodaria)", () => {
    expect(wf).toMatch(/^  workflow_dispatch:/m);
    expect(jobs.supabase).toMatch(/if: github\.event_name != 'pull_request' \|\| github\.event\.pull_request\.draft == false/);
  });
  it("permissões mínimas: o workflow só lê; o deploy lê e escreve só deployments", () => {
    expect(noComments(wf.slice(0, wf.indexOf("\njobs:\n")))).toMatch(/^permissions:\n  contents: read\n/m);
    expect(deploy).toMatch(/permissions:\n      contents: read\n      deployments: write[^\n]*\n/);
    expect(deploy).not.toMatch(/contents: write|id-token|packages: write|actions: write/);
  });
  it("sem o passo 'latest', sem 'stale' e sem cancelar deploy em andamento; histórico completo para a guarda", () => {
    expect(deploy).not.toMatch(/stale|id: latest/);
    expect(deploy).toMatch(/fetch-depth: 0/);
    expect(deploy).toMatch(/concurrency:\n\s+group: deploy-producao\n\s+cancel-in-progress: false/);
  });
  it("ordem dos passos: segredos → guarda → publicar → confirmar → registrar → resumo; publicar/confirmar/registrar só se a guarda liberou", () => {
    expect(stepNames).toEqual([
      "actions/checkout@v4", "Conferir os segredos do deploy", "Guarda - nunca publicar por cima de um commit mais novo", "actions/setup-node@v4",
      "Publicar em produção", "Confirmar na Vercel que o SHA testado é o publicado", "Registrar a publicação confirmada no GitHub", "Resumo - SHA testado e SHA publicado",
    ]);
    for (const name of ["Publicar em produção", "Confirmar na Vercel", "Registrar a publicação confirmada"]) expect(deploy).toMatch(new RegExp(`${name}[^\\n]*\\n(?:\\s+id: \\w+\\n)?\\s+if: steps\\.guard\\.outputs\\.publish == 'true'`));
    expect(at(/Registrar a publicação/)).toBeGreaterThan(at(/Confirmar na Vercel/));
    expect(deploy).toMatch(/Resumo[^\n]*\n\s+if: always\(\)/);
  });
  it("publica o SHA testado com CLI em versão FIXA, marca o deploy com deployedSha e confirma pelo mesmo filtro", () => {
    expect(deploy).toMatch(/VERCEL_CLI: vercel@\d+\.\d+\.\d+/);
    expect(deploy).toContain('deploy --prod --yes --meta "deployedSha=$GITHUB_SHA"');
    expect(deploy).toContain("meta-deployedSha=$GITHUB_SHA");
    expect(deploy).toContain("scripts/f27-confirmar-publicacao.sh");
    expect(deploy).not.toMatch(/vercel pull|vercel build|--prebuilt|vercel@latest/);
  });
  it("o registro no GitHub só usa o URL CONFIRMADO (saída do passo de confirmação), nunca o da publicação", () => {
    expect(deploy).toContain("DEPLOY_URL: ${{ steps.confirm.outputs.url }}");
    expect(deploy).not.toContain("steps.publish.outputs.url }}");
  });
  it("segredos: só como env de passo (3 passos x 3 segredos), nunca no job inteiro, em run ou em echo; GH_TOKEN é o token do próprio workflow", () => {
    expect(deploy.slice(0, deploy.indexOf("    steps:"))).not.toContain("secrets.");
    const withSecret = deploy.split("\n").filter((l) => l.includes("secrets."));
    expect(withSecret).toHaveLength(9); // conferência, publicação e confirmação
    for (const l of withSecret) expect(l).toMatch(/^\s{10}VERCEL_(TOKEN|ORG_ID|PROJECT_ID): \$\{\{ secrets\.VERCEL_(TOKEN|ORG_ID|PROJECT_ID) \}\}$/);
    expect(deploy).not.toMatch(/echo[^\n]*(VERCEL_TOKEN|secrets\.)/);
    expect(deploy.match(/GH_TOKEN: \$\{\{ github\.token \}\}/g)).toHaveLength(2); // guarda e registro
    expect(deploy).not.toMatch(/VERCEL_TOKEN[^\n]*github\.token|GH_TOKEN: \$\{\{ secrets/);
  });
  it("sem os segredos, falha cedo com mensagem clara", () => {
    expect(deploy).toMatch(/for v in VERCEL_TOKEN VERCEL_ORG_ID VERCEL_PROJECT_ID/);
    expect(deploy).toContain("::error::Falta o segredo");
  });
  it("o resumo mostra o SHA testado e o publicado (confirmado), e diz quando NÃO publicou", () => {
    expect(deploy).toContain("SHA testado");
    expect(deploy).toContain("SHA publicado (confirmado na Vercel)");
    expect(deploy).toContain("NÃO publicado");
    expect(deploy).toContain("Publicação NÃO confirmada");
  });
  it("os jobs de teste não publicam nada", () => {
    expect(jobs.unit).not.toMatch(/vercel/i);
    expect(jobs.supabase).not.toMatch(/vercel/i);
  });
});

// --- execução real dos scripts -------------------------------------------------------------------------------------------------------------------
const tmp: string[] = [];
afterEach(() => { while (tmp.length) rmSync(tmp.pop()!, { recursive: true, force: true }); });
const mk = () => { const d = mkdtempSync(join(tmpdir(), "f27-")); tmp.push(d); return d; };
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8" }).trim();
const commit = (dir: string, file: string, text: string) => { mkdirSync(join(dir, file, ".."), { recursive: true }); writeFileSync(join(dir, file), text); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", file + text); return git(dir, "rev-parse", "HEAD"); };
const script = (n: string) => join(root, "scripts", n);
const stubGh = (bin: string, body: string) => { mkdirSync(bin, { recursive: true }); writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash\n${body}\n`); chmodSync(join(bin, "gh"), 0o755); };

describe("f27-guarda-deploy.sh (nunca publica por cima de um commit mais novo)", () => {
  // O gh simulado devolve o que a API devolveria DEPOIS do --jq: "id sha" por linha e, para cada id, o estado do último status.
  const run = (dir: string, sha: string, records: { id: string; sha: string; state: string }[] | "erro") => {
    const bin = join(dir, "bin"); const out = join(dir, "out");
    stubGh(bin, records === "erro" ? "exit 1" : `case "$2" in
  repos/*/deployments\\?environment=Production*) printf '%s\\n' ${records.map((r) => `'${r.id} ${r.sha}'`).join(" ") || "''"} ;;
  repos/*/deployments/*/statuses*) id="\${2#*/deployments/}"; id="\${id%%/*}"; case "$id" in ${records.map((r) => `${r.id}) echo '${r.state}' ;;`).join(" ")} *) echo '' ;; esac ;;
  *) exit 1 ;;
esac`);
    const r = spawnSync("bash", [script("f27-guarda-deploy.sh")], { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_SHA: sha, GITHUB_REPOSITORY: "o/r", GITHUB_OUTPUT: out } });
    return { status: r.status, text: r.stdout + r.stderr, out: existsSync(out) ? readFileSync(out, "utf8") : "" };
  };
  const repo = () => { const dir = mk(); git(dir, "init", "-q", "-b", "main"); const a = commit(dir, "src/a.ts", "1"); const b = commit(dir, "src/b.ts", "2"); const c = commit(dir, "src/c.ts", "3"); return { dir, a, b, c }; };

  it("sem nenhuma publicação registrada: publica", () => {
    const { dir, c } = repo();
    const r = run(dir, c, []);
    expect(r.status).toBe(0); expect(r.out).toContain("publish=true");
  });
  it("o último publicado é mais velho: publica", () => {
    const { dir, a, c } = repo();
    const r = run(dir, c, [{ id: "9", sha: a, state: "success" }]);
    expect(r.status).toBe(0); expect(r.out).toContain("publish=true"); expect(r.out).toContain(`last=${a}`);
  });
  it("o último publicado é o MESMO commit: publica de novo (redeploy)", () => {
    const { dir, c } = repo();
    const r = run(dir, c, [{ id: "9", sha: c, state: "success" }]);
    expect(r.status).toBe(0); expect(r.out).toContain("publish=true");
  });
  it("o commit testado é ANTERIOR ao último publicado: não publica (e não é erro)", () => {
    const { dir, a, c } = repo();
    const r = run(dir, a, [{ id: "9", sha: c, state: "success" }]);
    expect(r.status).toBe(0); expect(r.out).toContain("publish=false"); expect(r.out).toContain(`last=${c}`); expect(r.text).toContain("ANTERIOR");
  });
  it("registros sem sucesso (falhou, pendente) são ignorados: vale o primeiro com success", () => {
    const { dir, a, b, c } = repo();
    // o mais novo do registro (c) falhou; o último publicado de verdade é b, então a é anterior e c é mais novo
    expect(run(dir, a, [{ id: "9", sha: c, state: "failure" }, { id: "8", sha: b, state: "success" }]).out).toContain("publish=false");
    expect(run(dir, c, [{ id: "9", sha: c, state: "failure" }, { id: "8", sha: b, state: "success" }]).out).toContain("publish=true");
    expect(run(dir, c, [{ id: "9", sha: a, state: "pending" }]).out).toContain("publish=true"); // só pendente = nada publicado ainda
  });
  it("o último publicado não está no histórico do checkout: falha em voz alta (não adivinha)", () => {
    const { dir, c } = repo();
    const r = run(dir, c, [{ id: "9", sha: "1234567890123456789012345678901234567890", state: "success" }]);
    expect(r.status).not.toBe(0); expect(r.text).toContain("não está no histórico"); expect(r.out).not.toContain("publish=");
  });
  it("histórico divergente (nenhum é ancestral do outro): falha em voz alta", () => {
    const { dir, a, c } = repo();
    git(dir, "checkout", "-q", "-b", "outro", a);
    const d = commit(dir, "src/d.ts", "4");
    git(dir, "checkout", "-q", "main");
    const r = run(dir, c, [{ id: "9", sha: d, state: "success" }]);
    expect(r.status).not.toBe(0); expect(r.text).toContain("divergiram"); expect(r.out).not.toContain("publish=");
  });
  it("API do GitHub com erro: falha (na dúvida, não publica)", () => {
    const { dir, c } = repo();
    const r = run(dir, c, "erro");
    expect(r.status).not.toBe(0); expect(r.out).not.toContain("publish=true");
  });
});

describe("f27-confirmar-publicacao.sh (publicado = confirmado na Vercel, não 'a CLI terminou sem erro')", () => {
  const SHA = "a".repeat(40);
  const dep = (over: Record<string, unknown> = {}) => ({ url: "naya-x-projetonaya.vercel.app", target: "production", state: "READY", readyState: "READY", meta: { deployedSha: SHA }, ...over });
  const confirm = (json: string, sha = SHA) => spawnSync("bash", [script("f27-confirmar-publicacao.sh")], { input: json, encoding: "utf8", env: { ...process.env, GITHUB_SHA: sha } });
  it("deployment de produção READY com o deployedSha do commit testado: imprime a URL", () => {
    const r = confirm(JSON.stringify({ deployments: [dep({ url: "outro.vercel.app", meta: { deployedSha: "b".repeat(40) } }), dep()] }));
    expect(r.status).toBe(0); expect(r.stdout.trim()).toBe("naya-x-projetonaya.vercel.app");
  });
  it("ignora linhas de aviso antes do JSON", () => {
    expect(confirm(`aviso qualquer\n${JSON.stringify({ deployments: [dep()] })}`).stdout.trim()).toBe("naya-x-projetonaya.vercel.app");
  });
  it.each([
    ["SHA diferente", { deployments: [dep({ meta: { deployedSha: "c".repeat(40) } })] }],
    ["ainda construindo", { deployments: [dep({ state: "BUILDING", readyState: "BUILDING" })] }],
    ["com erro", { deployments: [dep({ state: "ERROR", readyState: "ERROR" })] }],
    ["não é produção", { deployments: [dep({ target: null })] }],
    ["sem meta", { deployments: [dep({ meta: {} })] }],
    ["lista vazia", { deployments: [] }],
    ["resposta sem deployments", { error: { code: "forbidden" } }],
  ])("%s: NÃO confirma (erro)", (_n, body) => {
    const r = confirm(JSON.stringify(body));
    expect(r.status).not.toBe(0); expect(r.stderr).toContain("NÃO está confirmada"); expect(r.stdout.trim()).toBe("");
  });
  it("resposta que não é JSON: NÃO confirma", () => {
    expect(confirm("<html>erro</html>").status).not.toBe(0);
  });
});

describe("f27-registrar-deploy.sh (grava o deployment Production só com a URL confirmada)", () => {
  const registrar = (env: Record<string, string>) => {
    const dir = mk(); const bin = join(dir, "bin"); const log = join(dir, "log");
    stubGh(bin, `echo "ARGS: $*" >> "${log}"; if [ -t 0 ]; then :; else cat >> "${log}"; echo >> "${log}"; fi; case "$*" in *--jq*) echo 4242 ;; esac`);
    const r = spawnSync("bash", [script("f27-registrar-deploy.sh")], { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_SHA: "d".repeat(40), GITHUB_REPOSITORY: "o/r", RUN_URL: "https://github.com/o/r/actions/runs/1", ...env } });
    return { status: r.status, log: existsSync(log) ? readFileSync(log, "utf8") : "", text: r.stdout + r.stderr };
  };
  it("cria o deployment Production do SHA e depois o status success com a URL (https)", () => {
    const r = registrar({ DEPLOY_URL: "naya-x-projetonaya.vercel.app" });
    expect(r.status).toBe(0);
    const calls = r.log.split("ARGS: ").slice(1);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("api -X POST repos/o/r/deployments --input - --jq .id");
    const first = JSON.parse(calls[0].slice(calls[0].indexOf("{")));
    expect(first).toMatchObject({ ref: "d".repeat(40), environment: "Production", production_environment: true, transient_environment: false, auto_merge: false, required_contexts: [] });
    expect(calls[1]).toContain("repos/o/r/deployments/4242/statuses");
    expect(JSON.parse(calls[1].slice(calls[1].indexOf("{")))).toMatchObject({ state: "success", environment_url: "https://naya-x-projetonaya.vercel.app", log_url: "https://github.com/o/r/actions/runs/1" });
  });
  it("sem URL confirmada não registra nada", () => {
    const r = registrar({ DEPLOY_URL: "" });
    expect(r.status).not.toBe(0); expect(r.log).toBe("");
  });
});
