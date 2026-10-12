#!/usr/bin/env bash
# F27: registra no GitHub (ambiente Production) que o SHA testado foi publicado e confirmado. É o que a guarda (f27-guarda-deploy.sh) lê na próxima vez.
# Só roda DEPOIS da confirmação. Entrada (env): GITHUB_SHA, GITHUB_REPOSITORY, DEPLOY_URL, RUN_URL, GH_TOKEN (gh).
set -euo pipefail
sha="${GITHUB_SHA:?GITHUB_SHA ausente}"
repo="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY ausente}"
url="${DEPLOY_URL:?DEPLOY_URL ausente}"
case "$url" in https://*) ;; *) url="https://$url" ;; esac
id="$(jq -n --arg ref "$sha" '{ref:$ref, environment:"Production", production_environment:true, transient_environment:false, auto_merge:false, required_contexts:[], description:"Publicado pelo CI depois dos testes verdes"}' \
  | gh api -X POST "repos/$repo/deployments" --input - --jq .id)"
jq -n --arg url "$url" --arg log "${RUN_URL:-}" '{state:"success", environment_url:$url, log_url:$log, description:"Publicação confirmada na Vercel"}' \
  | gh api -X POST "repos/$repo/deployments/$id/statuses" --input - >/dev/null
echo "Registrado: $sha publicado em $url (deployment $id)."
