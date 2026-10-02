#!/usr/bin/env bash
# Mede, no banco ligado (supabase link), o tempo das funções/consultas mais afetadas pela RLS por linha, como uma
# pessoa logada (papel authenticated). Cada consulta roda 3 vezes dentro de uma transação desfeita (nada é gravado).
# Uso: scripts/medir-rls.sh [slug-da-empresa]   (padrão: studio-exemplo)
set -euo pipefail
SLUG="${1:-studio-exemplo}"
q() { supabase db query --linked "$1" 2>&1; }
C=$(q "select id from clients where slug='$SLUG'" | grep -o '[0-9a-f]\{8\}-[0-9a-f-]\{27\}' | head -1)
U=$(q "select user_id from members where client_id='$C' limit 1" | grep -o '[0-9a-f]\{8\}-[0-9a-f-]\{27\}' | head -1)
[ -n "$C" ] && [ -n "$U" ] || { echo "empresa ou membro não encontrados"; exit 1; }
AS="set local role authenticated; select set_config('request.jwt.claims','{\"sub\":\"$U\",\"role\":\"authenticated\"}',true); set local statement_timeout='120s';"
run() { # $1 = rótulo, $2 = consulta
  local t=""; for i in 1 2 3; do
    r=$(q "begin; $AS explain (analyze, timing off) $2; rollback;" | grep -oE "Execution Time: [0-9.]+" | cut -d' ' -f3)
    t="$t $r"
  done
  med=$(echo $t | tr ' ' '\n' | sort -n | sed -n 2p)
  printf "%-34s mediana %8s ms   (%s )\n" "$1" "$med" "$t"
}
run "alerts"                       "select alerts('$C')"
run "panel_compare 30d"            "select panel_compare('$C', now()-interval '30 days', now())"
run "service_dashboard 30d"        "select service_dashboard('$C', now()-interval '30 days', now())"
run "message_heatmap 30d"          "select message_heatmap('$C', now()-interval '30 days', now())"
run "after_hours 30d"              "select after_hours('$C', now()-interval '30 days', now())"
run "nps_report 12m"               "select nps_report('$C', now()-interval '365 days', now())"
run "waiting_reply"                "select waiting_reply('$C')"
run "team_unread"                  "select team_unread('$C')"
run "brain_maturity"               "select brain_maturity('$C')"
run "contact_crm lista (100)"      "select id,name from contact_crm where client_id='$C' order by last_activity desc nulls last limit 100"
run "contact_crm contagem aguard." "select count(*) from contact_crm where client_id='$C' and awaiting_reply = true and days_since_activity <= 7"
run "respostas página (25)"        "select survey_responses_page('$C','todas',null,'',25,0)"
run "respostas nota<=6 (615)"      "select survey_responses_page('$C','baixa',null,'',25,0)"
run "nps_responses 30d contagem"   "select count(*) from nps_responses where client_id='$C' and created_at >= now()-interval '30 days'"
