#!/usr/bin/env bash
# Gera um pg_dump (formato custom) do banco e o cifra com age. Nada em texto claro vai para disco: o dump passa
# direto pelo pipe para o age. Depois confere que o arquivo cifrado não está vazio.
# Uso: BACKUP_DATABASE_URL=... BACKUP_AGE_RECIPIENT=age1... scripts/backup.sh arquivo.dump.age
# BACKUP_DATABASE_URL: use a string do "Session pooler" do Supabase (funciona em IPv4, como no GitHub Actions).
set -euo pipefail
OUT="${1:?uso: scripts/backup.sh arquivo.dump.age}"
: "${BACKUP_DATABASE_URL:?defina BACKUP_DATABASE_URL}"
: "${BACKUP_AGE_RECIPIENT:?defina BACKUP_AGE_RECIPIENT (chave pública age1...)}"
case "$BACKUP_AGE_RECIPIENT" in age1*) ;; *) echo "BACKUP_AGE_RECIPIENT deve ser uma chave pública age1..." >&2; exit 1 ;; esac

pg_dump --format=custom --no-owner --no-privileges --dbname="$BACKUP_DATABASE_URL" \
  | age --recipient "$BACKUP_AGE_RECIPIENT" --output "$OUT"

[ -s "$OUT" ] || { echo "backup vazio" >&2; exit 1; }
echo "backup gerado: $OUT ($(wc -c < "$OUT") bytes)"
