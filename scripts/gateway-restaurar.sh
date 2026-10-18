#!/usr/bin/env bash
# F47: restaura um backup do Postgres da Evolution (gateway) num Postgres DESCARTÁVEL e confere o resultado. Funciona em qualquer máquina com
# Docker e age: não depende do Mac nem do contêiner de produção. Ver docs/gateway-backup.md.
#
# Uso:
#   scripts/gateway-restaurar.sh BACKUP.dump.age CHAVE_PRIVADA.key [--keep]
#
# - Sobe um contêiner `postgres:15` (a MESMA imagem, fixada por digest, de infra/gateway/docker-compose.yml) com senha aleatória, sem porta
#   publicada e sem volume nomeado; o contêiner e o volume anônimo somem quando ele é parado (docker run --rm).
# - Decifra com a chave privada pelo pipe (nada em texto claro vai para o disco) e roda pg_restore com --exit-on-error.
# - Imprime só CONTAGENS (instâncias, sessões, migrations); nenhum valor de segredo.
# - Sem --keep, para o contêiner ao fim. Com --keep, deixa-o rodando para você conferir (a mensagem final diz como parar).
#
# A chave privada (AGE-SECRET-KEY-...) NUNCA deve ficar no Mac nem em repositório: traga-a do gerenciador de senhas só para esta restauração
# e apague o arquivo depois. Este script nunca imprime a chave.
#
# Não faz o teste de compatibilidade com o bot_token cifrado no Supabase: ele exige a NAYA_SECRET e é um passo à parte (docs/gateway-backup.md).
set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
COMPOSE="$ROOT/infra/gateway/docker-compose.yml"
log() { printf '%s gateway-restaurar: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERRO: $*" >&2; exit 1; }

BACKUP="${1:-}"; IDENTITY="${2:-}"; KEEP_RUNNING=0
[ -n "$BACKUP" ] && [ -n "$IDENTITY" ] || die "uso: scripts/gateway-restaurar.sh BACKUP.dump.age CHAVE_PRIVADA.key [--keep]"
if [ "${3:-}" = "--keep" ]; then KEEP_RUNNING=1; elif [ -n "${3:-}" ]; then die "argumento desconhecido: $3"; fi
[ -f "$BACKUP" ] || die "backup não encontrado: $BACKUP"
[ -f "$IDENTITY" ] || die "chave privada não encontrada: $IDENTITY"
command -v docker >/dev/null || die "docker não encontrado"
command -v age >/dev/null || die "age não encontrado"
[ "$(head -c 21 "$BACKUP")" = "age-encryption.org/v1" ] || die "o arquivo não é um arquivo age válido"

IMAGE="$(sed -n 's/^[[:space:]]*image:[[:space:]]*\(postgres:15@sha256:[0-9a-f]\{64\}\)[[:space:]]*$/\1/p' "$COMPOSE" | head -n 1)"
[ -n "$IMAGE" ] || die "não achei a imagem do Postgres (por digest) em $COMPOSE"

NAME="naya-gateway-restore-$(date -u +%Y%m%dT%H%M%SZ)"
PW="$(openssl rand -hex 16)"
log "subindo Postgres descartável $NAME"
docker run --rm -d --name "$NAME" -e POSTGRES_USER=evo -e POSTGRES_PASSWORD="$PW" -e POSTGRES_DB=evolution "$IMAGE" >/dev/null || die "não consegui subir o contêiner"
unset PW
stop_container() { docker stop "$NAME" >/dev/null 2>&1 || true; }
OK=0
finish() { if [ "$OK" != "1" ] || [ "$KEEP_RUNNING" != "1" ]; then stop_container; fi; }
trap finish EXIT

READY=0
for _ in $(seq 1 60); do
  if docker exec "$NAME" pg_isready -U evo -d evolution >/dev/null 2>&1; then READY=1; break; fi
  sleep 1
done
[ "$READY" = "1" ] || die "o Postgres descartável não ficou pronto"
sleep 3 # o entrypoint reinicia o servidor uma vez depois de criar o banco

log "restaurando (decifra pelo pipe, sem texto claro em disco)"
age --decrypt --identity "$IDENTITY" "$BACKUP" | docker exec -i "$NAME" pg_restore --no-owner --no-privileges --exit-on-error -U evo -d evolution \
  || die "falha ao decifrar ou restaurar (chave errada, arquivo corrompido ou dump incompatível)"

q() { docker exec "$NAME" psql -U evo -d evolution -At -c "$1"; }
INSTANCES="$(q 'select count(*) from evolution_api."Instance"')"
SESSIONS="$(q 'select count(*) from evolution_api."Session"')"
MIGRATIONS="$(q 'select count(*) from evolution_api._prisma_migrations')"
[ "$INSTANCES" -ge 1 ] || die "nenhuma instância restaurada"
[ "$SESSIONS" -ge 1 ] || die "nenhuma sessão restaurada"
log "restauração concluída: Instance=$INSTANCES Session=$SESSIONS migrations=$MIGRATIONS (compare com a origem; sem valores de segredo)"
OK=1
if [ "$KEEP_RUNNING" = "1" ]; then
  log "contêiner mantido: $NAME (sem porta publicada). Para parar e apagar: docker stop $NAME"
else
  log "parando o contêiner descartável $NAME"
fi
