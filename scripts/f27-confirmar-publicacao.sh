#!/usr/bin/env bash
# F27: confirma, pela resposta da API da Vercel (JSON no stdin), que o SHA testado ficou publicado: existe um deployment de PRODUÇÃO, READY, marcado com
# --meta deployedSha=<SHA testado>. "A CLI terminou sem erro" não basta. Imprime a URL confirmada; sem confirmação, sai com erro.
# Entrada (env): GITHUB_SHA. Saída: URL (stdout).
set -euo pipefail
sha="${GITHUB_SHA:?GITHUB_SHA ausente}"
json="$(sed -n '/^[[:space:]]*{/,$p')" # ignora qualquer aviso antes do JSON
url="$(printf '%s' "$json" | jq -er --arg sha "$sha" '
  [ .deployments[]? | select(.target == "production" and (.state // .readyState) == "READY" and (.meta.deployedSha // "") == $sha) ] | first | .url')" || {
  echo "::error::Não encontrei na Vercel um deployment de produção READY com deployedSha=$sha. A publicação NÃO está confirmada." >&2; exit 1; }
printf '%s\n' "$url"
