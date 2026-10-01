-- Consumidor interno da fila crm_tasks (kind='mensagem_ia'): até aqui, Campanhas, Indicações, Pesquisas
-- (Enviar para audiência) e o Radar colocavam mensagens em "fila", mas nada nunca as processava de verdade —
-- confirmado por investigação: nenhum cron, webhook ou trecho de core.ts lia essa fila. 6 tarefas reais de uma
-- campanha de 29/09/2026 ficaram represadas em 'fila' como prova. Esta migration só liga o consumidor; quem cria
-- as tarefas (dispatchCampaign, inviteReferrers, sendToAudience, queueTasks) continua exatamente como está.

-- "processando"/"falhou": mesmos dois conceitos que automation_runs já usa (claim atômico + estado terminal de
-- erro) — não são status novos de verdade, são os dois que já faltavam aqui. "enviada" e "cancelada" já existiam
-- na tabela e nunca tinham sido usados de propósito; passam a significar exatamente o que já prometiam.
alter table public.crm_tasks drop constraint crm_tasks_status_check;
alter table public.crm_tasks add constraint crm_tasks_status_check
  check (status in ('fila', 'processando', 'enviada', 'feita', 'cancelada', 'falhou'));
-- Quando a linha foi reivindicada (não quando foi criada): permite recuperar uma reivindicação travada (o worker
-- morreu no meio) depois de alguns minutos — mesmo padrão de automation_runs.claimed_at.
alter table public.crm_tasks add column claimed_at timestamptz;
-- "reason" já existe e já significa outra coisa (o motivo da tarefa, ex. "Campanha: Drenagem..."); o erro de
-- processamento precisa de uma coluna própria para não confundir os dois sentidos.
alter table public.crm_tasks add column last_error text;

-- Reivindica um lote de mensagens elegíveis de forma atômica ("for update skip locked" garante que duas
-- execuções do cron, ou dois workers, nunca peguem a mesma linha) e recupera reivindicações travadas há mais de
-- 10 minutos — mesma estrutura de claim_automation_runs/claim_daily_summary.
--
-- Janela de elegibilidade de 24h (created_at >= now() - 24h): decisão explícita para não disparar
-- automaticamente nenhum backlog antigo só porque o consumidor passou a existir — inclui as 6 tarefas de teste
-- de 29/09/2026, que ficam de fora por desenho e exigem uma decisão manual separada, não um efeito colateral
-- desta migration. 24h (e não uma janela mais curta) dá margem para o cron ficar indisponível por algumas horas
-- sem perder mensagens legítimas, mas ainda protege contra qualquer backlog de dias.
--
-- send_after: coluna que já existia (usada hoje só por campanhas agendadas) e também passa a servir para adiar
-- uma tarefa fora do horário silencioso/funcionamento da empresa — sem precisar de coluna nova para isso.
create or replace function public.claim_crm_tasks(batch int default 20)
returns setof public.crm_tasks
language plpgsql security definer set search_path = public as $$
begin
  return query
    update crm_tasks
    set status = 'processando', claimed_at = now()
    where id in (
      select id from crm_tasks
      where kind = 'mensagem_ia'
        and (
          (status = 'fila' and (send_after is null or send_after <= now()) and created_at >= now() - interval '24 hours')
          or (status = 'processando' and claimed_at < now() - interval '10 minutes')
        )
      order by created_at
      limit batch
      for update skip locked
    )
    returning *;
end;
$$;
revoke execute on function public.claim_crm_tasks(int) from public, anon, authenticated;
grant execute on function public.claim_crm_tasks(int) to service_role;

-- Dispara o motor a cada 5 minutos, mesmo lote (20) e mesmo segredo do Vault que automations/resumo-diario já
-- usam — nenhuma infraestrutura nova. Quem envia de verdade é deliverToChannel (TypeScript), reaproveitado tal
-- qual as automações já usam; esta migration só liga o gatilho.
do $$
begin
  perform cron.schedule(
    'mensagem-ia-worker',
    '*/5 * * * *',
    $job$select net.http_post(
      url := 'https://naya-liard.vercel.app/api/cron/mensagem-ia',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'automations_cron_secret'), ''),
        'Content-Type', 'application/json'
      ),
      body := '{}'::jsonb
    );$job$
  );
exception when others then
  raise notice 'não foi possível agendar mensagem-ia-worker (pg_cron indisponível): %', sqlerrm;
end $$;
