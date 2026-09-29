-- Etapa 6C: agendamento pela conversa e pela página pública só é confirmado depois que a equipe aprova.
-- Continua travando o horário assim que é pedido (o "pendente" entra na mesma trava contra horário duplo);
-- a equipe vê quem marcou e o horário pedido e aprova ou recusa.
alter table public.appointments drop constraint appointments_status_check;
alter table public.appointments add constraint appointments_status_check
  check (status in ('pendente', 'marcado', 'confirmado', 'compareceu', 'faltou', 'cancelado'));

alter table public.client_settings add column if not exists booking_needs_approval boolean not null default true;

create or replace function public.alerts(target uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'waiting', (select count(*) from public.waiting_reply(target)),
    'detractors', (select count(*) from nps_responses where client_id = target and score <= 6 and replied_at is null and created_at > now() - interval '30 days'),
    'brain_pending', (select count(*) from brain_pending where client_id = target and status = 'aberta'),
    'unconfirmed_tomorrow', (select count(*) from public.talk_today(target) where reason = 'confirmar'),
    'team_tasks', (select count(*) from crm_tasks where client_id = target and kind = 'contato_equipe' and status = 'fila'),
    'rewards', (select count(*) from referral_rewards where client_id = target and status = 'liberado'),
    'pending_approval', (select count(*) from appointments where client_id = target and status = 'pendente'),
    'ai_budget_pct', (select case when (b ->> 'budget_cents')::int > 0 then round((b ->> 'cost_micros')::numeric / 10000 / (b ->> 'budget_cents')::numeric, 2) end from (select public.ai_spend_today(target) as b) x)
  );
$$;
