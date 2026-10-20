-- Fila de automações: índice parcial para a reivindicação de execuções "processando" que ficaram presas.
--
-- Problema (confirmado com EXPLAIN simples em produção, sem ANALYZE): claim_automation_runs e claim_email_marketing_runs
-- escolhem, a cada ciclo do worker (pg_cron, de 5 em 5 minutos), as execuções
--   (status = 'agendado' e due_at <= now())  OU  (status = 'processando' e claimed_at < now() - 10 minutos).
-- O primeiro ramo tem índice (automation_runs_due_idx, parcial em status = 'agendado'); o segundo não tinha nenhum. Como um OR só
-- vira acesso por índice quando os DOIS ramos têm índice, o planner fazia varredura completa (Seq Scan) de automation_runs
-- a cada ciclo, mesmo com a fila vazia, e o custo cresce com a tabela inteira (execuções já enviadas, que nunca mais são lidas aqui).
--
-- Este índice cobre exatamente o segundo ramo. É parcial: só indexa as linhas em 'processando', que são poucas e passageiras
-- (a execução volta a 'enviado', 'pulado' etc. logo depois de reivindicada), então ocupa quase nada e quase não custa escrita.
-- Com ele, o planner pode combinar os dois índices (BitmapOr) em vez de varrer a tabela.
--
-- SÓ UM ÍNDICE NOVO: não altera nem remove índice, função, dado ou regra de acesso. Nenhuma lógica da fila muda.
-- CREATE INDEX comum, como em 20261115000001: "concurrently" não roda dentro da transação da migração. Aqui ele é seguro:
-- um índice parcial sobre quase nenhuma linha termina em milissegundos (precisa ler a tabela uma vez para avaliar o predicado),
-- e só nesse instante bloqueia escritas em automation_runs.
create index if not exists automation_runs_processando_claimed_idx
  on public.automation_runs (claimed_at)
  where status = 'processando';

-- Estatísticas atualizadas para o planner considerar o índice (a última análise automática da tabela é antiga).
analyze public.automation_runs;
