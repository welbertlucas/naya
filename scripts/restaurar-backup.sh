#!/usr/bin/env bash
# Restaura um backup cifrado (scripts/backup.sh) em um banco VAZIO ou descartável.
# Uso: scripts/restaurar-backup.sh arquivo.dump.age chave-privada.txt postgresql://...destino
# A chave privada (AGE-SECRET-KEY-...) fica fora do repo. NUNCA aponte o destino para a produção sem querer:
# o script recusa se o destino não for confirmado com CONFIRMO_RESTAURAR=sim.
set -euo pipefail
ARQ="${1:?uso: scripts/restaurar-backup.sh arquivo.dump.age chave-privada.txt url-destino}"
CHAVE="${2:?informe o arquivo da chave privada}"
DESTINO="${3:?informe a URL do banco de destino}"
[ "${CONFIRMO_RESTAURAR:-}" = "sim" ] || { echo "defina CONFIRMO_RESTAURAR=sim para restaurar em: ${DESTINO##*@}" >&2; exit 1; }

age --decrypt --identity "$CHAVE" "$ARQ" \
  | pg_restore --no-owner --no-privileges --exit-on-error --dbname="$DESTINO"
echo "restauração concluída"
