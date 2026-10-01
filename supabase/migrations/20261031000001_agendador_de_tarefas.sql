-- Agendador de tarefas genérico: motor por trás de lembretes/confirmações (Etapa 7), detecção de falta,
-- encerramento automático de conversa, disparo de NPS e (depois) sincronização do Naya Connect. Ninguém ainda
-- cria linhas de automation_runs automaticamente — esta migration só liga o motor que as processa.

-- pg_cron/pg_net não existem no PGlite dos testes locais (só no Supabase de verdade) — sem isso não teria como
-- rodar a suíte de testes com esta migration aplicada. O resto da migration (schema, função) roda em qualquer um.
do $$
begin
  create extension if not exists pg_cron with schema pg_catalog;
  create extension if not exists pg_net with schema extensions;
exception when others then
  raise notice 'pg_cron/pg_net indisponíveis neste banco (normal em testes locais com PGlite): %', sqlerrm;
end $$;

-- "processando": estado transitório enquanto uma execução do motor está tratando a linha (evita duas execuções
-- sobrepostas pegarem a mesma tarefa — a trava de verdade é o "for update skip locked" da função abaixo).
alter table public.automation_runs drop constraint automation_runs_status_check;
alter table public.automation_runs add constraint automation_runs_status_check
  check (status in ('agendado', 'processando', 'enviado', 'pulado', 'cancelado', 'falhou'));
-- Quando a linha foi reivindicada (não quando foi criada): permite recuperar uma reivindicação que travou
-- (o worker morreu no meio) depois de alguns minutos, sem ficar presa para sempre em "processando".
alter table public.automation_runs add column claimed_at timestamptz;

-- Reivindica um lote de tarefas vencidas (ou presas há muito tempo em "processando") de forma atômica: duas
-- execuções do motor rodando ao mesmo tempo nunca pegam a mesma linha ("for update skip locked" resolve isso
-- no próprio Postgres, sem precisar de fila externa). security definer porque o motor roda com a chave de
-- serviço, que já ignora RLS — mas só o service_role pode chamar esta função (revoke abaixo), nunca uma pessoa
-- logada: ela atravessa empresas de propósito (o motor processa o lote inteiro, de todas as empresas, de uma vez).
create or replace function public.claim_automation_runs(batch int default 20)
returns setof public.automation_runs
language plpgsql security definer set search_path = public as $$
begin
  return query
    update automation_runs
    set status = 'processando', claimed_at = now()
    where id in (
      select id from automation_runs
      where (status = 'agendado' and due_at <= now())
         or (status = 'processando' and claimed_at < now() - interval '10 minutes')
      order by due_at
      limit batch
      for update skip locked
    )
    returning *;
end;
$$;
revoke execute on function public.claim_automation_runs(int) from public, anon, authenticated;
grant execute on function public.claim_automation_runs(int) to service_role;

-- Dispara o motor a cada 5 minutos. O pg_net só chama a rota (gatilho); quem processa de verdade é a função da
-- Vercel, reaproveitando o mesmo jeito de mandar mensagem que o painel de Conversas já usa (deliverToChannel) —
-- em vez de reescrever em SQL a parte de autenticação/envio do canal, que já existe e já é testada em TypeScript.
-- O segredo do header fica no Vault do Supabase (vault.create_secret, rodado à parte, nunca commitado em texto
-- puro) sob o nome 'automations_cron_secret' — a rota confere o mesmo valor lido da própria variável de ambiente
-- CRON_SECRET (Vercel). Se o segredo ainda não existir no Vault quando esta migration rodar, o job fica agendado
-- mesmo assim, só chamando a rota sem header válido (ela responde 401) até o segredo ser criado.
do $$
begin
  perform cron.schedule(
    'automations-worker',
    '*/5 * * * *',
    $job$select net.http_post(
      url := 'https://naya-liard.vercel.app/api/cron/automations',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'automations_cron_secret'), ''),
        'Content-Type', 'application/json'
      ),
      body := '{}'::jsonb
    );$job$
  );
exception when others then
  raise notice 'não foi possível agendar automations-worker (pg_cron indisponível): %', sqlerrm;
end $$;
