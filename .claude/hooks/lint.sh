#!/usr/bin/env bash
# Eslint só no arquivo alterado. Não bloqueia nada: a edição já aconteceu; só avisa a IA.
f=$(jq -r '.tool_input.file_path // empty' 2>/dev/null)
case "$f" in *.ts|*.tsx) ;; *) exit 0 ;; esac
cd "$CLAUDE_PROJECT_DIR" 2>/dev/null || exit 0
[ -x node_modules/.bin/eslint ] || exit 0
out=$(node_modules/.bin/eslint --cache --cache-location node_modules/.cache/eslint/ "$f" 2>&1) && exit 0
echo "$out" | head -20 >&2
exit 2
