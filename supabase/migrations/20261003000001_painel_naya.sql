-- Painel da equipe Naya: todas as empresas numa tela só (antes de entrar no sistema de cada uma).
-- Só a equipe Naya recebe dados; para qualquer outra pessoa a função devolve vazio.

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
      (select coalesce(sum(u.cost_micros), 0) from ai_usage u where u.client_id = cl.id and u.created_at >= date_from and u.created_at < date_to) as ai_cost_micros,
      (select coalesce(sum(u.cost_micros), 0) from ai_usage u where u.client_id = cl.id
         and u.created_at >= (date_trunc('day', now() at time zone cl.timezone)) at time zone cl.timezone) as ai_today_micros,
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
      'ai_cost_micros', coalesce(sum(ai_cost_micros), 0), 'waiting', coalesce(sum(waiting), 0), 'channels_error', coalesce(sum(channels_error), 0)) from rows),
    'clients', coalesce((select jsonb_agg(to_jsonb(r) order by r.demo, r.name) from rows r), '[]'::jsonb),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'messages', d.n) order by d.day) from (
        select date_trunc('day', m.created_at at time zone 'America/Sao_Paulo')::date as day, count(*) as n
        from messages m join cl on cl.id = m.client_id where m.created_at >= date_from and m.created_at < date_to group by 1) d), '[]'::jsonb)
  );
$$;
