#!/usr/bin/env bash
# F27: decide se o SHA testado pode ir para produção. Nunca publica um commit que seja ANTERIOR ao último publicado.
# Fonte do "último publicado": o deployment mais recente do ambiente Production no GitHub com status success (o job de deploy grava um a cada publicação).
# Entrada (env): GITHUB_SHA, GITHUB_REPOSITORY, GH_TOKEN (gh). Saída: publish=true|false e last=<sha> em $GITHUB_OUTPUT (ou na tela).
# Qualquer erro (API do GitHub fora do ar, histórico incompleto, SHA publicado fora da história) FALHA o job: na dúvida, não se publica.
set -euo pipefail
sha="${GITHUB_SHA:?GITHUB_SHA ausente}"
repo="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY ausente}"
out="${GITHUB_OUTPUT:-/dev/stdout}"

last=""
ids="$(gh api "repos/$repo/deployments?environment=Production&per_page=20" --jq '.[] | "\(.id) \(.sha)"')"
while read -r id dsha; do
  [ -n "${id:-}" ] || continue
  state="$(gh api "repos/$repo/deployments/$id/statuses?per_page=1" --jq '.[0].state // ""')"
  if [ "$state" = "success" ]; then last="$dsha"; break; fi
done <<< "$ids"

emit() { printf 'publish=%s\nlast=%s\n' "$1" "$last" >> "$out"; }

if [ -z "$last" ]; then
  echo "Sem publicação anterior registrada: pode publicar $sha."; emit true; exit 0
fi
if [ "$last" = "$sha" ]; then
  echo "O último publicado já é $sha (nova publicação do mesmo commit)."; emit true; exit 0
fi
if ! git cat-file -e "$last^{commit}" 2>/dev/null; then
  echo "::error::O último SHA publicado ($last) não está no histórico deste checkout. Não vou adivinhar a ordem: publique manualmente depois de conferir."; exit 1
fi
if git merge-base --is-ancestor "$sha" "$last"; then
  echo "::notice::$sha é ANTERIOR ao último publicado ($last): não publica por cima de um commit mais novo."; emit false; exit 0
fi
if git merge-base --is-ancestor "$last" "$sha"; then
  echo "$sha é mais novo que o último publicado ($last): pode publicar."; emit true; exit 0
fi
echo "::error::$sha e o último publicado ($last) divergiram (histórico reescrito?). Não publico sozinho: confira a main."; exit 1
