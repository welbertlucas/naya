// F47: guardas estáticas do LaunchAgent do backup diário do gateway. O ensaio de verdade (render e validação com plutil, install --dry-run, install e
// uninstall num HOME falso com o launchctl desligado, cópia instalada rodando no ambiente mínimo do launchd) foi feito à mão; ver docs/gateway-backup.md.
// O que NÃO dá para provar aqui nem à mão sem instalar no Mac do dono: o disparo agendado e a recuperação depois do sono.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const path = (rel: string) => join(process.cwd(), rel);
const read = (rel: string) => readFileSync(path(rel), "utf8");
const strip = (text: string) => text.replace(/^\s*#.*$/gm, "");
const plist = read("infra/gateway/launchd/br.ia.naya.gateway-backup.plist.template");
const agentRaw = read("scripts/gateway-backup-agent.sh");
const agent = strip(agentRaw);
const backup = strip(read("scripts/gateway-backup.sh"));
const plistNoComments = plist.replace(/<!--[\s\S]*?-->/g, "");

describe("F47: plist modelo do LaunchAgent", () => {
  it("é um LaunchAgent do usuário com o rótulo br.ia.naya.gateway-backup, sem RunAtLoad e sem KeepAlive", () => {
    expect(plistNoComments).toMatch(/<key>Label<\/key>\s*<string>br\.ia\.naya\.gateway-backup<\/string>/);
    expect(plistNoComments).toMatch(/<key>RunAtLoad<\/key>\s*<false\/>/);
    expect(plistNoComments).not.toMatch(/KeepAlive|WatchPaths|QueueDirectories|StartInterval|UserName|GroupName/);
  });

  it("agenda uma vez por dia às 03:30 (StartCalendarInterval, que recupera a execução perdida no sono)", () => {
    expect(plistNoComments).toMatch(/<key>StartCalendarInterval<\/key>\s*<dict>\s*<key>Hour<\/key>\s*<integer>3<\/integer>\s*<key>Minute<\/key>\s*<integer>30<\/integer>\s*<\/dict>/);
  });

  it("roda o script COPIADO para uma pasta estável em ~/Library (não o checkout), com bash do sistema", () => {
    expect(plistNoComments).toContain("<string>/bin/bash</string>");
    expect(plistNoComments).toContain("<string>__HOME__/Library/Application Support/naya-gateway-backup/scripts/gateway-backup.sh</string>");
    expect(plistNoComments).not.toMatch(/\/Users\/|~\/naya|worktrees/);
  });

  it("o PATH do plist alcança docker, age e gh (Homebrew e ~/.docker/bin) e o log fica em ~/Library/Logs", () => {
    const p = plistNoComments.match(/<key>PATH<\/key>\s*<string>([^<]+)<\/string>/)![1];
    for (const dir of ["/opt/homebrew/bin", "__HOME__/.docker/bin", "/usr/bin", "/bin"]) expect(p, dir).toContain(dir);
    expect(plistNoComments).toContain("<string>__HOME__/Library/Logs/naya-gateway-backup.log</string>");
  });

  it("nenhum segredo no modelo: nada de token, chave ou GH_TOKEN (o token fica no Keychain)", () => {
    expect(plist).not.toMatch(/GH_TOKEN|github_pat_|ghp_|AGE-SECRET-KEY|PASSWORD|password/);
    expect(plistNoComments).not.toMatch(/EnvironmentVariables[\s\S]*GATEWAY_BACKUP_KEYCHAIN/);
  });
});

describe("F47: scripts/gateway-backup-agent.sh", () => {
  it("é executável, em modo estrito e compatível com o bash 3.2 do macOS", () => {
    expect(statSync(path("scripts/gateway-backup-agent.sh")).mode & 0o111).not.toBe(0);
    expect(agentRaw.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    expect(agentRaw).toMatch(/^set -euo pipefail$/m);
    expect(agentRaw).toMatch(/^umask 077$/m);
    expect(agent).not.toMatch(/\bmapfile\b|\breadarray\b|declare -A|\$\{[A-Za-z_]+(,,|\^\^)\}/);
  });

  it("nunca usa sudo nem LaunchDaemon, e só escreve em ~/Library do usuário", () => {
    // /Library/Launch* de SISTEMA é proibido; o do usuário ($HOME/Library/LaunchAgents) é o que o instalador usa
    expect(agent).not.toMatch(/\bsudo\b|LaunchDaemons|(?<!HOME)\/Library\/Launch|\/etc\/|\/usr\/local\/bin\/gateway/);
    expect(agent).toContain('INSTALL_DIR="$HOME/Library/Application Support/naya-gateway-backup"');
    expect(agent).toContain('PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"');
    expect(agent).toContain('LOG="$HOME/Library/Logs/naya-gateway-backup.log"');
  });

  it("carrega no domínio gráfico do usuário (gui/UID) e NÃO dispara backup nenhum ao instalar", () => {
    expect(agent).toContain('DOMAIN="gui/$(id -u)"');
    expect(agent).toContain('launchctl bootstrap "$DOMAIN" "$PLIST"');
    expect(agent).not.toMatch(/launchctl\s+(kickstart|start|load)\b[^\n]*\|\||^\s*launchctl\s+(kickstart|start)\b/m); // kickstart só aparece como texto de ajuda
    expect(agent).not.toMatch(/scripts\/gateway-backup\.sh["']?\s*(&&|;|\|)/);
  });

  it("copia só o script e a chave PÚBLICA, e valida o plist (plutil -lint) antes de instalar", () => {
    expect(agent).toContain('SCRIPT_REL="scripts/gateway-backup.sh"');
    expect(agent).toContain('PUB_REL="infra/gateway/backup-recipient.age.pub"');
    expect(agent.match(/^\s*cp "/gm)).toHaveLength(2);
    expect(agent).toContain("plutil -lint");
    expect(agent).toMatch(/preflight[\s\S]*?lint_rendered/);
  });

  it("só confere a EXISTÊNCIA do item do Keychain (sem -w): nunca lê nem imprime o token", () => {
    expect(agent).toMatch(/security find-generic-password -a "\$\{USER:-\$\(id -un\)\}" -s "\$KEYCHAIN" >\/dev\/null 2>&1/);
    expect(agent).not.toMatch(/find-generic-password[^\n]*\s-w\b|add-generic-password|GH_TOKEN/);
  });

  it("recusa chave pública inválida ou chave PRIVADA no arquivo, e script de backup com erro de sintaxe", () => {
    expect(agent).toContain("AGE-SECRET-KEY");
    expect(agent).toContain('bash -n "$ROOT/$SCRIPT_REL"');
    expect(agent).toMatch(/\^age1\[02-9ac-hj-np-z\]\{58\}\$/);
  });

  it("todo comando que muda algo tem --dry-run, e o desinstalar só apaga caminhos fixos sob ~/Library", () => {
    expect(agent).toMatch(/install\)[\s\S]*cmd_install/);
    expect(agent.match(/--dry-run/g)!.length).toBeGreaterThanOrEqual(4);
    expect(agent).toContain('[ "$INSTALL_DIR" = "$HOME/Library/Application Support/naya-gateway-backup" ] || die');
    const rms = agent.split("\n").filter((l) => /\brm\b/.test(l));
    for (const l of rms) expect(l, l).toMatch(/command rm -(f|rf) -- "(\$tmp|\$PLIST|\$INSTALL_DIR)"/);
  });

  it("o modo de ensaio (GATEWAY_AGENT_SKIP_LAUNCHCTL) é só o que pula launchctl; o caminho normal sempre chama launchctl", () => {
    expect(agent).toContain('launchctl_ok() { [ "${GATEWAY_AGENT_SKIP_LAUNCHCTL:-0}" != "1" ]; }');
    expect(agent).toContain("launchctl bootout");
    expect(agent).toContain("launchctl bootstrap");
  });
});

describe("F47: o script de backup sobrevive ao ambiente mínimo do launchd", () => {
  it("não depende da variável USER (cai para id -un) e acha a chave pública pela estrutura de pastas da cópia instalada", () => {
    expect(backup).toContain('${USER:-$(id -un)}');
    expect(backup).toContain('ROOT="$(cd "$(dirname "$0")/.." && pwd)"');
    expect(backup).toContain('RECIPIENT_FILE="${GATEWAY_BACKUP_RECIPIENT_FILE:-$ROOT/infra/gateway/backup-recipient.age.pub}"');
  });
});
