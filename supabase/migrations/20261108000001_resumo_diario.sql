-- Resumo diário por e-mail: tabela de log por tentativa (mesmo padrão já usado em ai_usage/speech_usage/
-- translation_usage) que serve, ao mesmo tempo, de registro de auditoria E de trava de idempotência — nenhum
-- mecanismo de agendamento novo, nenhuma automação_runs envolvida (o "dono" aqui é client_id+dia, que não é nem
-- agendamento nem conversa, não cabe nos índices parciais que o motor de automações já tem).
--
-- "falhou" não é uma trava permanente: a chave única é (client_id, day), não (client_id, day, status) — então
-- uma tentativa com status='falhou' pode ser reivindicada de novo mais tarde (hoje ou num reprocessamento futuro)
-- sem precisar de nenhuma mudança de schema. "enviado" sim é definitivo: o claim abaixo nunca mexe numa linha
-- que já deu certo.
create table public.daily_summary_log (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  day date not null,
  status text not null default 'processando' check (status in ('processando', 'enviado', 'falhou')),
  recipients int not null default 0,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, day)
);
create index daily_summary_log_client_idx on public.daily_summary_log (client_id, day desc);
select public.add_tenant_keys();

alter table public.daily_summary_log enable row level security;
create policy "ver" on public.daily_summary_log for select using (public.can_access(client_id));
-- Só o service_role escreve (o cron roda com a chave de serviço) — nenhuma policy de escrita de sessão, mesmo
-- padrão de automation_runs.

-- Reivindica o dia pra uma empresa: cria a linha (status='processando') se não existir, OU reabre uma tentativa
-- que tinha falhado — nunca mexe numa já 'enviado' nem numa 'processando' de outra execução concorrente
-- (ON CONFLICT com WHERE cobre os dois casos: enviado fica intocado, processando-de-outra-execução não bate na
-- condição e a linha simplesmente não muda, fazendo quem perdeu a corrida receber 0 linhas de volta).
create or replace function public.claim_daily_summary(p_client_id uuid, p_day date)
returns setof public.daily_summary_log
language sql security definer set search_path = public as $$
  insert into daily_summary_log (client_id, day, status, error, recipients, updated_at)
  values (p_client_id, p_day, 'processando', null, 0, now())
  on conflict (client_id, day) do update
    set status = 'processando', error = null, recipients = 0, updated_at = now()
    where daily_summary_log.status = 'falhou'
  returning *;
$$;
revoke execute on function public.claim_daily_summary(uuid, date) from public, anon, authenticated;
grant execute on function public.claim_daily_summary(uuid, date) to service_role;

-- Dispara a rota a cada hora cheia (granularidade de client_settings.summary_hour é por hora, não precisa de
-- mais que isso). Mesmo CRON_SECRET do agendador de automações (decisão aprovada) — nenhum segredo novo no Vault.
do $$
begin
  perform cron.schedule(
    'resumo-diario-worker',
    '0 * * * *',
    $job$select net.http_post(
      url := 'https://naya-liard.vercel.app/api/cron/resumo-diario',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'automations_cron_secret'), ''),
        'Content-Type', 'application/json'
      ),
      body := '{}'::jsonb
    );$job$
  );
exception when others then
  raise notice 'não foi possível agendar resumo-diario-worker (pg_cron indisponível): %', sqlerrm;
end $$;
