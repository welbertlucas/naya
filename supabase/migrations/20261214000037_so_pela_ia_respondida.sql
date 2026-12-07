-- "Resolvidas só pela IA" passa a contar só a conversa que a Naya RESPONDEU no período (achado de 07/12/2026: o painel dizia
-- "50% resolvidas só pela IA" enquanto o Caminho das conversas dizia "A Naya resolveu 0"; a diferença era a conversa sem resposta
-- nenhuma, que contava como resolvida pela IA). Agora:
--   ai_only   = não passou para a equipe, a equipe não respondeu e a Naya respondeu (o grupo 'ia' de conversation_path);
--   no_reply  = novo em panel_summary: ninguém respondeu e não passou para a equipe (o grupo 'sem_resposta').
-- Mesma correção em report_channels (relatório por canal) e staff_overview (painel da equipe Naya). O resto de cada função
-- é cópia da versão anterior (panel_summary: 20261214000012; report_channels: 20260929000002; staff_overview: 20261213000002).
-- Assinaturas iguais: as permissões de execução continuam as mesmas.
-- REVERSÃO: reaplicar os corpos das três migrations citadas.
CREATE OR REPLACE FUNCTION public.panel_summary(target uuid, date_from timestamp with time zone, date_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with conv as (
    select c.id, c.handoff_at, ch.kind as channel,
      exists (select 1 from messages m where m.conversation_id = c.id and m.author = 'equipe' and m.created_at >= date_from and m.created_at < date_to) as staff_replied,
      exists (select 1 from messages m where m.conversation_id = c.id and m.author = 'ia' and m.created_at >= date_from and m.created_at < date_to) as ai_replied
    from conversations c join channels ch on ch.id = c.channel_id
    where c.client_id = target
      and exists (select 1 from messages m where m.conversation_id = c.id and m.created_at >= date_from and m.created_at < date_to)
  ),
  appt as (
    select
      count(*) filter (where created_at >= date_from and created_at < date_to and status <> 'cancelado') as booked,
      count(*) filter (where starts_at >= date_from and starts_at < date_to and status = 'compareceu') as attended,
      count(*) filter (where starts_at >= date_from and starts_at < date_to and status = 'faltou') as no_show,
      count(*) filter (where starts_at >= date_from and starts_at < date_to and status = 'cancelado') as canceled
    from private.agenda_appointments where client_id = target
  ),
  sale as (
    select count(*) as n, coalesce(sum(amount), 0) as revenue
    from sales where client_id = target and sold_at >= date_from and sold_at < date_to
  ),
  nps as (
    select count(*) as n,
      count(*) filter (where score >= 9) as promoters,
      count(*) filter (where score <= 6) as detractors
    from nps_responses where client_id = target and created_at >= date_from and created_at < date_to
  )
  select jsonb_build_object(
    'conversations', (select count(*) from conv),
    'ai_only', (select count(*) from conv where handoff_at is null and not staff_replied and ai_replied),
    'ai_only_rate', (select case when count(*) > 0 then round(count(*) filter (where handoff_at is null and not staff_replied and ai_replied)::numeric / count(*), 4) end from conv),
    'no_reply', (select count(*) from conv where handoff_at is null and not staff_replied and not ai_replied),
    'handoffs', (select count(*) from conversations where client_id = target and handoff_at >= date_from and handoff_at < date_to),
    'new_contacts', (select count(*) from contacts where client_id = target and created_at >= date_from and created_at < date_to),
    'booked', appt.booked,
    'attended', appt.attended,
    'no_show', appt.no_show,
    'canceled', appt.canceled,
    'attendance_rate', case when appt.attended + appt.no_show > 0 then round(appt.attended::numeric / (appt.attended + appt.no_show), 4) end,
    'sales', sale.n,
    'revenue', sale.revenue,
    'ticket', case when sale.n > 0 then round(sale.revenue / sale.n, 2) end,
    'nps', case when nps.n > 0 then round(100.0 * (nps.promoters - nps.detractors) / nps.n) end,
    'nps_responses', nps.n,
    'by_channel', coalesce((select jsonb_agg(jsonb_build_object('channel', channel, 'conversations', n) order by n desc)
      from (select channel, count(*) as n from conv group by channel) x), '[]')
  )
  from appt, sale, nps;
$function$;

create or replace function public.report_channels(target uuid, date_from timestamptz, date_to timestamptz)
returns table (channel text, conversations bigint, ai_only bigint, ai_only_rate numeric, handoffs bigint, new_contacts bigint, sales bigint, revenue numeric)
language sql stable set search_path = public as $$
  with conv as (
    select v.id, ch.kind, v.handoff_at,
      exists (select 1 from messages m where m.conversation_id = v.id and m.author = 'equipe' and m.created_at >= date_from and m.created_at < date_to) as staff,
      exists (select 1 from messages m where m.conversation_id = v.id and m.author = 'ia' and m.created_at >= date_from and m.created_at < date_to) as ai
    from conversations v join channels ch on ch.id = v.channel_id
    where v.client_id = target and exists (select 1 from messages m where m.conversation_id = v.id and m.created_at >= date_from and m.created_at < date_to)
  ),
  first_channel as (
    select c.id, c.created_at, (select ci.channel_kind from contact_identities ci where ci.contact_id = c.id order by ci.created_at limit 1) as kind
    from contacts c where c.client_id = target
  ),
  kinds as (select kind from conv union select kind from first_channel where created_at >= date_from and created_at < date_to and kind is not null)
  select k.kind,
    (select count(*) from conv where conv.kind = k.kind),
    (select count(*) from conv where conv.kind = k.kind and handoff_at is null and not staff and ai),
    (select case when count(*) > 0 then round(count(*) filter (where handoff_at is null and not staff and ai)::numeric / count(*), 4) end from conv where conv.kind = k.kind),
    (select count(*) from conv where conv.kind = k.kind and handoff_at >= date_from and handoff_at < date_to),
    (select count(*) from first_channel f where f.kind = k.kind and f.created_at >= date_from and f.created_at < date_to),
    (select count(*) from sales s join first_channel f on f.id = s.contact_id where s.client_id = target and f.kind = k.kind and s.sold_at >= date_from and s.sold_at < date_to),
    (select coalesce(sum(s.amount), 0) from sales s join first_channel f on f.id = s.contact_id where s.client_id = target and f.kind = k.kind and s.sold_at >= date_from and s.sold_at < date_to)
  from kinds k order by 2 desc;
$$;

create or replace function public.staff_overview(date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with cl as (
    select c.* from clients c where public.is_staff()
  ), conv as (
    select v.client_id, v.id, v.handoff_at,
      exists (select 1 from messages m where m.conversation_id = v.id and m.author = 'equipe') as team,
      exists (select 1 from messages m where m.conversation_id = v.id and m.author = 'ia') as ai
    from conversations v join cl on cl.id = v.client_id
    where exists (select 1 from messages m where m.conversation_id = v.id and m.direction = 'in' and m.created_at >= date_from and m.created_at < date_to)
  ), rows as (
    select cl.id, cl.slug, cl.name, cl.segment, cl.plan, cl.demo, cl.created_at, cl.daily_ai_budget_cents,
      (select count(*) from members m where m.client_id = cl.id) as members,
      (select count(*) from channels ch where ch.client_id = cl.id and ch.active and ch.status = 'conectado') as channels_on,
      (select count(*) from channels ch where ch.client_id = cl.id and ch.active and ch.status = 'erro') as channels_error,
      (select count(*) from conv where conv.client_id = cl.id) as conversations,
      (select count(*) from conv where conv.client_id = cl.id and not conv.team and conv.ai and conv.handoff_at is null) as ai_only,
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
