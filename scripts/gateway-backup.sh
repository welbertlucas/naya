#!/usr/bin/env bash
# F47: backup diário do Postgres da Evolution (gateway do WhatsApp). Ver docs/gateway-backup.md.
#
# Faz um pg_dump (formato custom) DENTRO do contêiner (o Mac não tem pg_dump), cifra com age pelo pipe (nada em texto claro vai para o disco
# do Mac), confere o arquivo, envia como asset de um release de um repositório privado dedicado e mantém só as KEEP cópias mais novas.
#
# Uso:
#   scripts/gateway-backup.sh                 backup completo (precisa do token no Keychain, ver abaixo)
#   scripts/gateway-backup.sh --dry-run [dir] gera e confere o arquivo cifrado em dir (padrão: pasta atual), SEM enviar nada
#
# Configuração (todas opcionais; os padrões são os da Naya):
#   GATEWAY_PG_CONTAINER          contêiner do Postgres do gateway            (naya-ensaio-postgres-1)
#   GATEWAY_BACKUP_RECIPIENT_FILE arquivo com a chave PÚBLICA age             (infra/gateway/backup-recipient.age.pub)
#   GATEWAY_BACKUP_REPO           repositório privado dos backups             (welbertlucas/naya-gateway-backups)
#   GATEWAY_BACKUP_TAG            tag do release que guarda os assets         (backups)
#   GATEWAY_BACKUP_KEEP           quantas cópias manter                       (7)
#   GATEWAY_BACKUP_KEYCHAIN       serviço do Keychain com o token fino        (naya-gateway-backup-gh)
#   GH_TOKEN                      se já definido, não consulta o Keychain
#
# SEGURANÇA: o token vem do Keychain, vive só no ambiente deste processo e nunca é impresso. A chave PRIVADA do age NÃO está neste Mac:
# por isso o script não consegue abrir o próprio backup; a validação do conteúdo é feita ANTES de cifrar.
set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CONTAINER="${GATEWAY_PG_CONTAINER:-naya-ensaio-postgres-1}"
RECIPIENT_FILE="${GATEWAY_BACKUP_RECIPIENT_FILE:-$ROOT/infra/gateway/backup-recipient.age.pub}"
REPO="${GATEWAY_BACKUP_REPO:-welbertlucas/naya-gateway-backups}"
TAG="${GATEWAY_BACKUP_TAG:-backups}"
KEEP="${GATEWAY_BACKUP_KEEP:-7}"
KEYCHAIN="${GATEWAY_BACKUP_KEYCHAIN:-naya-gateway-backup-gh}"

log() { printf '%s gateway-backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERRO: $*" >&2; exit 1; }

DRY_RUN=0
OUT_DIR="."
if [ "${1:-}" = "--dry-run" ]; then DRY_RUN=1; OUT_DIR="${2:-.}"; elif [ -n "${1:-}" ]; then die "argumento desconhecido: $1"; fi
case "$KEEP" in ''|*[!0-9]*) die "GATEWAY_BACKUP_KEEP deve ser um número inteiro" ;; esac
[ "$KEEP" -ge 2 ] || die "GATEWAY_BACKUP_KEEP deve ser pelo menos 2 (nunca apagar a única cópia válida)"

command -v docker >/dev/null || die "docker não encontrado"
command -v age >/dev/null || die "age não encontrado"
[ -f "$RECIPIENT_FILE" ] || die "arquivo da chave pública não encontrado: $RECIPIENT_FILE"
RECIPIENT="$(grep -E '^age1[02-9ac-hj-np-z]{58}$' "$RECIPIENT_FILE" | head -n 1 || true)"
[ -n "$RECIPIENT" ] || die "o arquivo da chave pública não tem uma linha age1... válida (a chave PRIVADA nunca deve estar aqui)"
grep -q 'AGE-SECRET-KEY' "$RECIPIENT_FILE" && die "o arquivo do destinatário contém uma chave PRIVADA; recuse e troque a chave"
[ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" = "true" ] || die "o contêiner $CONTAINER não está rodando"
[ -d "$OUT_DIR" ] || die "pasta de saída não existe: $OUT_DIR"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/gateway-backup.XXXXXX")"
[ -n "$TMP" ] && [ -d "$TMP" ] || die "não consegui criar a pasta temporária"
cleanup() { [ -n "${TMP:-}" ] && [ -d "$TMP" ] && command rm -rf -- "$TMP"; return 0; }
trap cleanup EXIT

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="naya-gateway-$STAMP.dump.age"
DUMP_CMD='exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-privileges'

# 1) Passada de conferência: o dump é lido por pg_restore --list (só o índice) e precisa listar as tabelas que importam. Nada vai para disco.
docker exec "$CONTAINER" sh -c "$DUMP_CMD" | docker exec -i "$CONTAINER" pg_restore --list > "$TMP/toc.txt" 2> "$TMP/toc.err" \
  || die "falha ao gerar ou ler o dump para conferência (pg_dump/pg_restore --list)"
TOC_LINES="$(wc -l < "$TMP/toc.txt" | tr -d ' ')"
[ "$TOC_LINES" -ge 20 ] || die "índice do dump pequeno demais ($TOC_LINES linhas)"
for t in Instance Session; do grep -q "TABLE evolution_api $t " "$TMP/toc.txt" || die "o dump não lista a tabela evolution_api.$t"; done
grep -q 'TABLE DATA evolution_api Session ' "$TMP/toc.txt" || die "o dump não traz os dados de evolution_api.Session"

# 2) Passada que vale: o dump passa direto pelo age; o arquivo cifrado é a única coisa que chega ao disco do Mac.
docker exec "$CONTAINER" sh -c "$DUMP_CMD" | age --recipient "$RECIPIENT" --output "$TMP/$FILE" \
  || die "falha ao gerar o dump cifrado"

# 3) Conferência do arquivo cifrado (a chave privada não está aqui: confere formato, tamanho e soma).
[ -s "$TMP/$FILE" ] || die "backup vazio"
[ "$(head -c 21 "$TMP/$FILE")" = "age-encryption.org/v1" ] || die "o arquivo gerado não é um arquivo age válido"
SIZE="$(wc -c < "$TMP/$FILE" | tr -d ' ')"
[ "$SIZE" -ge 1024 ] || die "backup pequeno demais ($SIZE bytes)"
SUM="$(shasum -a 256 "$TMP/$FILE" | cut -d ' ' -f 1)"
( cd "$TMP" && printf '%s  %s\n' "$SUM" "$FILE" > "$FILE.sha256" )
log "backup gerado: $FILE ($SIZE bytes, sha256 ${SUM:0:12}..., índice com $TOC_LINES linhas)"

if [ "$DRY_RUN" = "1" ]; then
  cp "$TMP/$FILE" "$TMP/$FILE.sha256" "$OUT_DIR/"
  log "dry-run: nada foi enviado; arquivos em $OUT_DIR/"
  exit 0
fi

# 4) Envio. O token vem do Keychain (ou de GH_TOKEN), só para este processo, e nunca é impresso.
command -v gh >/dev/null || die "gh não encontrado"
if [ -z "${GH_TOKEN:-}" ]; then
  # sob o launchd a variável USER pode não existir: cai para o nome do usuário atual
  GH_TOKEN="$(security find-generic-password -a "${USER:-$(id -un)}" -s "$KEYCHAIN" -w 2>/dev/null || true)"
  [ -n "$GH_TOKEN" ] || die "token não encontrado no Keychain (serviço $KEYCHAIN); ver docs/gateway-backup.md"
fi
export GH_TOKEN GH_PROMPT_DISABLED=1 GH_NO_UPDATE_NOTIFIER=1

gh release view "$TAG" -R "$REPO" >/dev/null 2>&1 || gh release create "$TAG" -R "$REPO" --title "Backups do gateway" \
  --notes "Backups cifrados (age) do Postgres do gateway Evolution. Só os arquivos .dump.age e .sha256; sem texto claro." --latest=false >/dev/null \
  || die "não consegui acessar nem criar o release $TAG em $REPO"
gh release upload "$TAG" "$TMP/$FILE" "$TMP/$FILE.sha256" -R "$REPO" >/dev/null || die "falha no envio ao release"

# 5) Conferência do envio ANTES de qualquer rotação: o asset existe, está 'uploaded', tem o mesmo tamanho e (se o GitHub informa) a mesma soma.
ASSET="$(gh api "repos/$REPO/releases/tags/$TAG" --jq ".assets[]|select(.name==\"$FILE\")|[.state,(.size|tostring),(.digest // \"\")]|@tsv")"
[ -n "$ASSET" ] || die "o asset $FILE não aparece no release depois do envio"
A_STATE="$(printf '%s' "$ASSET" | cut -f 1)"; A_SIZE="$(printf '%s' "$ASSET" | cut -f 2)"; A_DIGEST="$(printf '%s' "$ASSET" | cut -f 3)"
[ "$A_STATE" = "uploaded" ] || die "asset em estado inesperado: $A_STATE"
[ "$A_SIZE" = "$SIZE" ] || die "tamanho do asset ($A_SIZE) difere do arquivo local ($SIZE)"
if [ -n "$A_DIGEST" ] && [ "$A_DIGEST" != "sha256:$SUM" ]; then die "soma do asset difere da local"; fi
log "envio conferido: $REPO@$TAG/$FILE"

# 6) Rotação: mantém as KEEP cópias .dump.age mais novas (e os .sha256 delas); só roda depois da conferência acima.
ALL="$(gh api "repos/$REPO/releases/tags/$TAG" --jq '.assets[].name' | grep -E '^naya-gateway-[0-9]{8}T[0-9]{6}Z\.dump\.age$' | sort -r)"
COUNT="$(printf '%s\n' "$ALL" | grep -c . || true)"
N=0; DELETED=0
for name in $ALL; do
  N=$((N + 1))
  if [ "$N" -gt "$KEEP" ]; then
    gh release delete-asset "$TAG" "$name" -R "$REPO" -y >/dev/null || die "falha ao apagar o asset antigo $name"
    gh release delete-asset "$TAG" "$name.sha256" -R "$REPO" -y >/dev/null 2>&1 || true
    DELETED=$((DELETED + 1))
  fi
done
log "concluído: $((COUNT - DELETED)) cópia(s) mantida(s), $DELETED antiga(s) removida(s) (limite $KEEP)"
