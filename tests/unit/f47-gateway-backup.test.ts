// F47: guardas estáticas dos scripts de backup e restauração do gateway. O comportamento ponta a ponta foi ensaiado à mão num Postgres
// descartável com dados sintéticos e chave age temporária (docs/gateway-backup.md); aqui ficam as regras que nunca podem regredir.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const path = (rel: string) => join(process.cwd(), rel);
const read = (rel: string) => readFileSync(path(rel), "utf8");
const strip = (text: string) => text.replace(/^\s*#.*$/gm, ""); // sem comentários de linha inteira
const backup = strip(read("scripts/gateway-backup.sh"));
const restore = strip(read("scripts/gateway-restaurar.sh"));
const recipient = read("infra/gateway/backup-recipient.age.pub");

describe("F47: scripts do gateway", () => {
  it.each(["scripts/gateway-backup.sh", "scripts/gateway-restaurar.sh"])("%s é executável e roda em modo estrito, só legível pelo dono", (rel) => {
    expect(statSync(path(rel)).mode & 0o111, rel).not.toBe(0);
    const text = read(rel);
    expect(text.startsWith("#!/usr/bin/env bash\n"), rel).toBe(true);
    expect(text).toMatch(/^set -euo pipefail$/m);
    expect(text).toMatch(/^umask 077$/m);
  });

  it("funcionam com o bash 3.2 do macOS (o LaunchAgent usa o do sistema): sem mapfile, arrays associativos nem ${var,,}", () => {
    for (const code of [backup, restore]) {
      expect(code).not.toMatch(/\bmapfile\b|\breadarray\b|declare -A|\$\{[A-Za-z_]+(,,|\^\^)\}/);
    }
  });
});

describe("F47: chaves e segredos", () => {
  it("o arquivo do destinatário tem exatamente UMA chave pública age1 e nenhuma chave privada", () => {
    const keys = recipient.split("\n").filter((l) => /^age1[02-9ac-hj-np-z]{58}$/.test(l));
    expect(keys).toHaveLength(1);
    expect(recipient).not.toContain("AGE-SECRET-KEY");
  });

  it("nenhum script traz chave privada, token do GitHub ou senha literal", () => {
    for (const [name, code] of [["backup", backup], ["restaurar", restore]] as const) {
      // material de chave de verdade (a palavra solta existe de propósito na guarda que RECUSA chave privada no arquivo do destinatário)
      expect(code, name).not.toMatch(/AGE-SECRET-KEY-1[A-Z0-9]{10,}|ghp_[A-Za-z0-9]|github_pat_|gho_[A-Za-z0-9]/);
      expect(code, name).not.toMatch(/PASSWORD=(?!")[^\s$]/);
    }
  });

  it("o token nunca é impresso: não aparece em echo, printf ou log, nem em set -x", () => {
    for (const code of [backup, restore]) {
      expect(code).not.toMatch(/(echo|printf|log)[^\n]*\$\{?GH_TOKEN/);
      expect(code).not.toMatch(/set -x|set -o xtrace|bash -x/);
    }
  });

  it("o backup só pega o token do Keychain ou de GH_TOKEN e o exporta só dentro do processo", () => {
    // sob o launchd a variável USER pode não existir: a conta do Keychain cai para `id -un`
    expect(backup).toContain('security find-generic-password -a "${USER:-$(id -un)}" -s "$KEYCHAIN" -w');
    expect(backup).toMatch(/export GH_TOKEN /);
    expect(backup).not.toMatch(/>\s*[^\n]*GH_TOKEN|GH_TOKEN[^\n]*>>/);
  });
});

describe("F47: backup nunca grava texto claro e não apaga cópias sem conferir", () => {
  it("o dump sai de dentro do contêiner e passa direto pelo age (sem arquivo de dump em texto claro no Mac)", () => {
    expect(backup).toMatch(/docker exec "\$CONTAINER" sh -c "\$DUMP_CMD" \| age --recipient "\$RECIPIENT" --output/);
    expect(backup).not.toMatch(/pg_dump[^\n]*\s-f\s|pg_dump[^\n]*--file|>\s*"?\$TMP\/[^"\s]*\.dump"?(\s|$)/);
    expect(backup).not.toMatch(/\bcurl\b|\bwget\b/); // o único acesso externo é pelo gh
  });

  it("confere o conteúdo do dump ANTES de cifrar (tabelas Instance e Session no índice)", () => {
    expect(backup.indexOf("pg_restore --list")).toBeGreaterThan(-1);
    expect(backup.indexOf("pg_restore --list")).toBeLessThan(backup.indexOf("--recipient \"$RECIPIENT\" --output"));
    expect(backup).toContain("TABLE evolution_api $t ");
    expect(backup).toContain("TABLE DATA evolution_api Session ");
  });

  it("a rotação só roda DEPOIS da conferência do envio (existe, 'uploaded', mesmo tamanho e mesma soma)", () => {
    const sent = backup.indexOf("envio conferido");
    const del = backup.indexOf("gh release delete-asset");
    expect(sent).toBeGreaterThan(-1);
    expect(del).toBeGreaterThan(sent);
    expect(backup.indexOf('[ "$A_STATE" = "uploaded" ]')).toBeLessThan(sent);
    expect(backup.indexOf('[ "$A_SIZE" = "$SIZE" ]')).toBeLessThan(sent);
    expect(backup).toContain('"sha256:$SUM"');
  });

  it("nunca apaga a única cópia válida: KEEP padrão 7, mínimo 2, e só apaga o que casa com o padrão de nome dos backups", () => {
    expect(backup).toContain('KEEP="${GATEWAY_BACKUP_KEEP:-7}"');
    expect(backup).toMatch(/\[ "\$KEEP" -ge 2 \]/);
    expect(backup).toContain("^naya-gateway-[0-9]{8}T[0-9]{6}Z\\.dump\\.age$");
  });

  it("o único rm é a limpeza da pasta temporária criada por mktemp, protegida contra variável vazia", () => {
    const rms = backup.split("\n").filter((l) => /\brm\b/.test(l));
    expect(rms).toHaveLength(1);
    expect(rms[0]).toContain('[ -n "${TMP:-}" ] && [ -d "$TMP" ] && command rm -rf -- "$TMP"');
    expect(backup).toContain('mktemp -d "${TMPDIR:-/tmp}/gateway-backup.XXXXXX"');
  });

  it("recusa arquivo de destinatário com chave privada e exige o contêiner rodando", () => {
    expect(backup).toContain("AGE-SECRET-KEY");
    expect(backup).toContain("{{.State.Running}}");
  });
});

describe("F47: restauração só em Postgres descartável", () => {
  it("usa a MESMA imagem por digest do compose, com --rm, senha aleatória e sem porta publicada", () => {
    expect(restore).toContain("infra/gateway/docker-compose.yml");
    expect(restore).toMatch(/docker run --rm -d --name "\$NAME"/);
    expect(restore).toContain("openssl rand -hex 16");
    expect(restore).not.toMatch(/docker run[^\n]*\s-p\s|docker run[^\n]*--publish|network host/);
  });

  it("decifra pelo pipe, restaura com --exit-on-error, confere contagens e não imprime valores de segredo", () => {
    expect(restore).toMatch(/age --decrypt --identity "\$IDENTITY" "\$BACKUP" \| docker exec -i "\$NAME" pg_restore/);
    expect(restore).toContain("--exit-on-error");
    expect(restore).toMatch(/select count\(\*\) from evolution_api\."Instance"/);
    expect(restore).not.toMatch(/select\s+(token|creds|\*)/i);
  });

  it("nunca restaura sobre um contêiner existente: não referencia o contêiner de produção", () => {
    expect(restore).not.toContain("naya-ensaio");
    expect(restore).not.toMatch(/docker (rm|volume rm|compose)/);
  });
});
