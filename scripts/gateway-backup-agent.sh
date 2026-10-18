#!/usr/bin/env bash
# F47: instala, consulta e remove o LaunchAgent do backup diário do gateway. Ver docs/gateway-backup.md.
#
# Uso:
#   scripts/gateway-backup-agent.sh render [arquivo]     mostra (ou grava) o plist já com o seu HOME e valida com plutil; NÃO instala
#   scripts/gateway-backup-agent.sh install [--dry-run]  copia o script para uma pasta estável e carrega o agente; --dry-run só lista o que faria
#   scripts/gateway-backup-agent.sh status               só leitura: estado do agente, versão instalada e últimas linhas do log
#   scripts/gateway-backup-agent.sh uninstall [--dry-run] descarrega o agente e apaga o plist e a pasta instalada (o log fica)
#
# POR QUE COPIAR O SCRIPT: o agente não pode depender de qual branch está em ~/naya (o checkout muda). O instalador copia só dois arquivos
# (o script e a chave PÚBLICA) para ~/Library/Application Support/naya-gateway-backup. Depois de mudar o script no repositório, rode
# `install` de novo (é idempotente).
#
# SEGURANÇA: roda como o seu usuário (LaunchAgent), nunca com sudo, nunca LaunchDaemon. Só escreve em ~/Library. Não roda nenhum backup e não
# lê o token (só confere se o item do Keychain existe, sem -w). O instalador NUNCA é chamado por outro script.
#
# Só para ensaio: GATEWAY_AGENT_SKIP_LAUNCHCTL=1 pula as chamadas ao launchctl (combine com um HOME falso para testar a cópia sem tocar no launchd).
set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LABEL="br.ia.naya.gateway-backup"
INSTALL_DIR="$HOME/Library/Application Support/naya-gateway-backup"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/naya-gateway-backup.log"
TEMPLATE="$ROOT/infra/gateway/launchd/$LABEL.plist.template"
KEYCHAIN="${GATEWAY_BACKUP_KEYCHAIN:-naya-gateway-backup-gh}"
DOMAIN="gui/$(id -u)"
SCRIPT_REL="scripts/gateway-backup.sh"
PUB_REL="infra/gateway/backup-recipient.age.pub"

log() { printf 'gateway-backup-agent: %s\n' "$*"; }
die() { log "ERRO: $*" >&2; exit 1; }
launchctl_ok() { [ "${GATEWAY_AGENT_SKIP_LAUNCHCTL:-0}" != "1" ]; }

case "$HOME" in ''|*'|'*|*'&'*|*'\'*) die "HOME vazio ou com caractere que o instalador não trata ($HOME)" ;; esac
[ -f "$TEMPLATE" ] || die "modelo do plist não encontrado: $TEMPLATE"

render() { sed "s|__HOME__|$HOME|g" "$TEMPLATE"; }

lint_rendered() {
  local tmp; tmp="$(mktemp "${TMPDIR:-/tmp}/gateway-agent.XXXXXX")"
  render > "$tmp"
  if grep -q '__HOME__' "$tmp"; then command rm -f -- "$tmp"; die "sobrou marcador __HOME__ no plist renderizado"; fi
  if command -v plutil >/dev/null; then plutil -lint "$tmp" >/dev/null || { command rm -f -- "$tmp"; die "plist inválido (plutil -lint)"; }; fi
  command rm -f -- "$tmp"
}

preflight() {
  [ "$(uname -s)" = "Darwin" ] || die "este agente é só para macOS"
  [ -f "$ROOT/$SCRIPT_REL" ] || die "script não encontrado: $ROOT/$SCRIPT_REL"
  [ -f "$ROOT/$PUB_REL" ] || die "chave pública não encontrada: $ROOT/$PUB_REL"
  grep -qE '^age1[02-9ac-hj-np-z]{58}$' "$ROOT/$PUB_REL" || die "a chave pública não tem uma linha age1... válida"
  grep -q 'AGE-SECRET-KEY' "$ROOT/$PUB_REL" && die "o arquivo da chave pública contém uma chave PRIVADA"
  bash -n "$ROOT/$SCRIPT_REL" || die "o script de backup tem erro de sintaxe"
  for c in docker age gh security; do command -v "$c" >/dev/null || log "AVISO: '$c' não está no PATH desta sessão (o agente usa o PATH do plist)"; done
  # só confere a EXISTÊNCIA do item (sem -w): nunca lê nem imprime o token. No modo de ensaio (HOME falso) o Keychain real não é visível.
  if launchctl_ok; then
    security find-generic-password -a "${USER:-$(id -un)}" -s "$KEYCHAIN" >/dev/null 2>&1 \
      || die "item do Keychain '$KEYCHAIN' não encontrado: guarde o token antes (docs/gateway-backup.md)"
  else
    log "AVISO: modo de ensaio (GATEWAY_AGENT_SKIP_LAUNCHCTL=1): a checagem do Keychain foi pulada"
  fi
  lint_rendered
}

cmd_render() {
  lint_rendered
  if [ -n "${1:-}" ]; then render > "$1"; log "plist renderizado em $1 (válido; NADA foi instalado)"; else render; fi
}

cmd_install() {
  local dry=0
  if [ "${1:-}" = "--dry-run" ]; then dry=1; elif [ -n "${1:-}" ]; then die "argumento desconhecido: $1"; fi
  preflight
  log "verificações ok (plist válido, chave pública válida, script sem erro de sintaxe e item do Keychain conferido)"
  log "vai copiar $SCRIPT_REL e $PUB_REL para: $INSTALL_DIR"
  log "vai gravar o plist em: $PLIST"
  log "vai carregar o agente $LABEL em $DOMAIN (todo dia às 03:30; log em $LOG)"
  [ "$dry" = "1" ] && { log "--dry-run: nada foi alterado"; return 0; }
  mkdir -p "$INSTALL_DIR/scripts" "$INSTALL_DIR/infra/gateway" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
  cp "$ROOT/$SCRIPT_REL" "$INSTALL_DIR/$SCRIPT_REL"; chmod 755 "$INSTALL_DIR/$SCRIPT_REL"
  cp "$ROOT/$PUB_REL" "$INSTALL_DIR/$PUB_REL"; chmod 644 "$INSTALL_DIR/$PUB_REL"
  render > "$PLIST"; chmod 644 "$PLIST"
  if launchctl_ok; then
    launchctl bootout "$DOMAIN/$LABEL" >/dev/null 2>&1 || true
    launchctl bootstrap "$DOMAIN" "$PLIST" || die "launchctl bootstrap falhou"
    log "agente carregado. NENHUM backup foi disparado agora; o primeiro roda no próximo 03:30."
    log "para testar já (envia um backup de verdade): launchctl kickstart $DOMAIN/$LABEL"
  else
    log "GATEWAY_AGENT_SKIP_LAUNCHCTL=1: arquivos copiados, launchctl NÃO foi chamado"
  fi
}

cmd_status() {
  log "plist: $([ -f "$PLIST" ] && echo "existe ($PLIST)" || echo "não instalado")"
  if [ -f "$INSTALL_DIR/$SCRIPT_REL" ]; then
    if cmp -s "$ROOT/$SCRIPT_REL" "$INSTALL_DIR/$SCRIPT_REL"; then log "script instalado: igual ao do repositório"; else log "script instalado: DIFERENTE do repositório (rode install de novo para atualizar)"; fi
  else
    log "script instalado: não encontrado em $INSTALL_DIR"
  fi
  if launchctl_ok; then
    if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
      log "launchd: carregado"; launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -E '^\s*(state|runs|last exit code) =' | sed 's/^[[:space:]]*/  /'
    else
      log "launchd: NÃO carregado"
    fi
  fi
  if [ -f "$LOG" ]; then log "últimas linhas do log ($LOG):"; tail -n 5 "$LOG" | sed 's/^/  /'; else log "log ainda não existe"; fi
}

cmd_uninstall() {
  local dry=0
  if [ "${1:-}" = "--dry-run" ]; then dry=1; elif [ -n "${1:-}" ]; then die "argumento desconhecido: $1"; fi
  [ "$INSTALL_DIR" = "$HOME/Library/Application Support/naya-gateway-backup" ] || die "caminho de instalação inesperado; recuso apagar"
  log "vai descarregar $LABEL, apagar $PLIST e $INSTALL_DIR (o log $LOG fica)"
  [ "$dry" = "1" ] && { log "--dry-run: nada foi alterado"; return 0; }
  if launchctl_ok; then launchctl bootout "$DOMAIN/$LABEL" >/dev/null 2>&1 || true; fi
  command rm -f -- "$PLIST"
  [ -d "$INSTALL_DIR" ] && command rm -rf -- "$INSTALL_DIR"
  log "removido"
}

case "${1:-}" in
  render) shift; cmd_render "${1:-}" ;;
  install) shift; cmd_install "${1:-}" ;;
  status) cmd_status ;;
  uninstall) shift; cmd_uninstall "${1:-}" ;;
  *) die "uso: scripts/gateway-backup-agent.sh render [arquivo] | install [--dry-run] | status | uninstall [--dry-run]" ;;
esac
