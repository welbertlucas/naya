-- F31: retenção de 7 dias do histórico do pg_cron (cron.job_run_details).
--
-- Por quê: o pg_cron NÃO limpa esse histórico sozinho (documentação do Supabase: "not cleaned up automatically"). Em 19/10/2026 eram 10.994 linhas
--   (6,7 MB) desde 01/10, cerca de 594 por dia (~0,36 MB/dia, ~11 MB/mês), e nenhum job nem função do banco apagava nada. É só metadado de execução
--   (jobid, horário, status, tempo): não tem dado de cliente.
--
-- O que faz: um job diário em SQL puro (sem HTTP e sem segredo) às 07:15 UTC (04:15 em Brasília, fora dos minutos dos outros jobs) que apaga as
--   execuções com mais de 7 dias. coalesce(end_time, start_time): uma execução que nunca terminou também sai depois de 7 dias.
--
-- Escopo: SÓ cron.job_run_details. Não toca em cron.job (os agendamentos) nem em nenhuma tabela da Naya. Pré-condições conferidas por leitura em
--   19/10/2026 na produção: o papel postgres roda os jobs, é dono de todas as linhas, tem DELETE na tabela e BYPASSRLS (a tabela tem RLS com a política
--   cron_job_run_details_policy: username = current_user); sem gatilhos; só o índice da chave primária.
--
-- Efeito esperado (estimativa): o primeiro disparo apaga ~6,6 mil linhas e mantém ~4,4 mil (7 dias); o crescimento do histórico para. O tamanho em
--   disco NÃO encolhe de imediato (o espaço é reaproveitado); não rode VACUUM FULL por causa disto.
--
-- Risco conhecido: o histórico com mais de 7 dias deixa de existir. O batimento em worker_heartbeats guarda só o ÚLTIMO estado, não um histórico.
--   Se um dia for preciso guardar falhas por mais tempo, troque por: delete ... where (status = 'succeeded' and coalesce(end_time, start_time) <
--   now() - interval '7 days') or (status <> 'succeeded' and coalesce(end_time, start_time) < now() - interval '30 days').
--
-- Validação depois de aplicar (leituras): no dia seguinte, depois das 07:15 UTC, o job novo aparece em cron.job_run_details com status 'succeeded';
--   select count(*) from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days' deve dar ~0; sobram ~4.400 linhas;
--   os jobs de 5 minutos seguem com 288 execuções por dia e zero falhas; o tamanho da tabela para de crescer (compare em D+3 e D+7).
--
-- Reversão (a migration só avança; para desfazer, rode ou crie uma migration nova com):
--   select cron.unschedule('limpeza-historico-cron');
--   Isso só para os próximos DELETEs. As linhas já apagadas NÃO voltam (é metadado de execução).
--
-- pg_cron não existe no PGlite dos testes locais: o bloco tolera a ausência (mesmo padrão das migrações de agendador). Reaplicar é seguro:
--   cron.schedule com o mesmo nome atualiza o job em vez de criar outro.
do $$
begin
  perform cron.schedule(
    'limpeza-historico-cron',
    '15 7 * * *',
    $job$delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days';$job$
  );
exception when others then
  raise notice 'pg_cron indisponível neste banco (normal em testes locais com PGlite): %', sqlerrm;
end $$;
