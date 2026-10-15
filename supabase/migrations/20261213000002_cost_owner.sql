-- F22: quem paga cada custo de IA (decisão D0).
--  'company'  = IA da empresa, com a chave dela (a EMPRESA paga o provedor; o valor aqui é estimativa).
--  'platform' = vetores do Cérebro, voz e tradução (Azure): chave da Naya, paga pela NAYA.
-- O teto diário da empresa (ai_spend_today) passa a contar só o que é da empresa.
-- Voz e tradução já têm tabela própria de uso (speech_usage, translation_usage): são sempre da plataforma,
-- então só ganham o custo estimado em dólar (milionésimos), sem coluna cost_owner.

alter table public.ai_usage
  add column if not exists cost_owner text not null default 'company' check (cost_owner in ('company', 'platform'));
update public.ai_usage set cost_owner = 'platform' where task = 'embed' and cost_owner <> 'platform';

-- audio_ms: duração do áudio ouvido (Speech to Text cobra por hora de áudio); 0 nas falas geradas (cobradas por caractere).
alter table public.speech_usage
  add column if not exists cost_micros bigint not null default 0 check (cost_micros >= 0),
  add column if not exists audio_ms int not null default 0 check (audio_ms >= 0);
alter table public.translation_usage
  add column if not exists cost_micros bigint not null default 0 check (cost_micros >= 0);

-- Uso de IA no dia da empresa (teto de gasto): só custo da empresa.
create or replace function public.ai_spend_today(target uuid, now_at timestamptz default now())
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'cost_micros', coalesce(sum(u.cost_micros), 0),
    'calls', count(*),
    'budget_cents', (select daily_ai_budget_cents from clients where id = target)
  )
  from ai_usage u, clients c
  where c.id = target and u.client_id = target and u.cost_owner = 'company'
    and u.created_at >= (date_trunc('day', now_at at time zone c.timezone)) at time zone c.timezone;
$$;

-- Painel da equipe Naya: ai_cost_micros e ai_today_micros = IA das empresas; platform_cost_micros = o que a Naya paga
-- (vetores + voz + tradução no período). Mesmo corpo de 20261003000001, com os filtros e o campo novo.
create or replace function public.staff_overview(date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with cl as (
    select c.* from clients c where public.is_staff()
  ), conv as (
    select v.client_id, v.id, v.handoff_at,
      exists (select 1 from messages m where m.conversation_id = v.id and m.author = 'equipe') as team
    from conversations v join cl on cl.id = v.client_id
    where exists (select 1 from messages m where m.conversation_id = v.id and m.direction = 'in' and m.created_at >= date_from and m.created_at < date_to)
  ), rows as (
    select cl.id, cl.slug, cl.name, cl.segment, cl.plan, cl.demo, cl.created_at, cl.daily_ai_budget_cents,
      (select count(*) from members m where m.client_id = cl.id) as members,
      (select count(*) from channels ch where ch.client_id = cl.id and ch.active and ch.status = 'conectado') as channels_on,
      (select count(*) from channels ch where ch.client_id = cl.id and ch.active and ch.status = 'erro') as channels_error,
      (select count(*) from conv where conv.client_id = cl.id) as conversations,
      (select count(*) from conv where conv.client_id = cl.id and not conv.team and conv.handoff_at is null) as ai_only,
      (select count(*) from messages m where m.client_id = cl.id and m.created_at >= date_from and m.created_at < date_to) as messages,
      (select count(*) from contacts ct where ct.client_id = cl.id and ct.created_at >= date_from and ct.created_at < date_to) as new_contacts,
      (select count(*) from appointments a where a.client_id = cl.id and a.created_at >= date_from and a.created_at < date_to and a.status <> 'cancelado') as booked,
      (select coalesce(sum(u.cost_micros), 0) from ai_usage u where u.client_id = cl.id and u.cost_owner = 'company' and u.created_at >= date_from and u.created_at < date_to) as ai_cost_micros,
      (select coalesce(sum(u.cost_micros), 0) from ai_usage u where u.client_id = cl.id and u.cost_owner = 'company'
         and u.created_at >= (date_trunc('day', now() at time zone cl.timezone)) at time zone cl.timezone) as ai_today_micros,
      (select coalesce(sum(u.cost_micros), 0) from ai_usage u where u.client_id = cl.id and u.cost_owner = 'platform' and u.created_at >= date_from and u.created_at < date_to)
        + (select coalesce(sum(s.cost_micros), 0) from speech_usage s where s.client_id = cl.id and s.created_at >= date_from and s.created_at < date_to)
        + (select coalesce(sum(t.cost_micros), 0) from translation_usage t where t.client_id = cl.id and t.created_at >= date_from and t.created_at < date_to) as platform_cost_micros,
      (select count(*) from waiting_reply(cl.id)) as waiting,
      (select count(*) from brain_pending bp where bp.client_id = cl.id and bp.status = 'aberta') as brain_pending,
      (public.brain_maturity(cl.id) ->> 'score')::int as brain_score,
      (select max(m.created_at) from messages m where m.client_id = cl.id) as last_message_at
    from cl
  )
  select jsonb_build_object(
    'totals', (select jsonb_build_object(
      'clients', count(*), 'paying', count(*) filter (where not demo and plan <> 'teste'), 'trial', count(*) filter (where not demo and plan = 'teste'),
      'demo', count(*) filter (where demo), 'conversations', coalesce(sum(conversations), 0), 'ai_only', coalesce(sum(ai_only), 0),
      'messages', coalesce(sum(messages), 0), 'new_contacts', coalesce(sum(new_contacts), 0), 'booked', coalesce(sum(booked), 0),
      'ai_cost_micros', coalesce(sum(ai_cost_micros), 0), 'platform_cost_micros', coalesce(sum(platform_cost_micros), 0),
      'waiting', coalesce(sum(waiting), 0), 'channels_error', coalesce(sum(channels_error), 0)) from rows),
    'clients', coalesce((select jsonb_agg(to_jsonb(r) order by r.demo, r.name) from rows r), '[]'::jsonb),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'messages', d.n) order by d.day) from (
        select date_trunc('day', m.created_at at time zone 'America/Sao_Paulo')::date as day, count(*) as n
        from messages m join cl on cl.id = m.client_id where m.created_at >= date_from and m.created_at < date_to group by 1) d), '[]'::jsonb)
  );
$$;
