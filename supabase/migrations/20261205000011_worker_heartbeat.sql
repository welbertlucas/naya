-- F07-B: batimento do automations-worker (dead-man's switch). O pg_cron chama a rota do worker a cada 5 minutos; a rota grava aqui que começou e que
-- terminou, e um endpoint público e mínimo (/api/health/worker) diz ao monitor externo se o batimento está em dia. Nada aqui altera o pg_cron.
--
-- Uma linha por worker, global (sem client_id: o worker processa todas as empresas), então a tabela não cresce e não guarda dado de empresa nem pessoal.
-- last_result guarda só contagens; last_error, só texto curto do erro. NADA disso sai no endpoint público.
-- Só o servidor (service_role) lê e escreve: RLS ligado e sem política nenhuma, e sem privilégio para PUBLIC, anon e authenticated.
create table public.worker_heartbeats (
  worker text primary key,
  last_started_at timestamptz,   -- a rota autenticada começou uma rodada
  last_finished_at timestamptz,  -- a rodada terminou (com ou sem erro)
  last_ok_at timestamptz,        -- a rodada terminou sem erro (nem do processamento, nem das etapas de e-mail)
  last_error text,
  last_result jsonb
);
alter table public.worker_heartbeats enable row level security;
revoke all on public.worker_heartbeats from public, anon, authenticated;
grant select, insert, update, delete on public.worker_heartbeats to service_role;

-- Linha inicial: começa "em dia" (agora) para o endpoint não dar alarme falso nos primeiros minutos depois da migração. Se o worker não
-- bater nunca, o alarme dispara 15 minutos depois, que é o objetivo. Repetir a migração não muda uma linha que já existe.
insert into public.worker_heartbeats (worker, last_started_at, last_ok_at) values ('automations', now(), now()) on conflict (worker) do nothing;
