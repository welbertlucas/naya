-- Métricas num lugar só: painel, e-mail das 8h e MCP chamam estas funções. Nenhuma tela calcula número.
-- Todas respeitam as regras de acesso de quem chama (security invoker): empresa de outra pessoa volta zerada.
-- Definições em docs/METRICAS.md.

create or replace function public.panel_summary(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with conv as (
    select c.id, c.handoff_at, ch.kind as channel,
      exists (select 1 from messages m where m.conversation_id = c.id and m.author = 'equipe' and m.created_at >= date_from and m.created_at < date_to) as staff_replied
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
    from appointments where client_id = target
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
    'ai_only', (select count(*) from conv where handoff_at is null and not staff_replied),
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
$$;

-- Mesmo período imediatamente anterior, para comparar ("ontem x anteontem", "7 dias x 7 dias anteriores").
create or replace function public.panel_compare(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'current', public.panel_summary(target, date_from, date_to),
    'previous', public.panel_summary(target, date_from - (date_to - date_from), date_from)
  );
$$;

-- Retorno por anúncio: contatos que chegaram por ele e vendas desses contatos no período.
create or replace function public.ads_return(target uuid, date_from timestamptz, date_to timestamptz)
returns table (ad_id uuid, name text, contacts bigint, booked bigint, sales bigint, revenue numeric)
language sql stable set search_path = public as $$
  select a.id, coalesce(a.name, 'Anúncio ' || a.external_id),
    (select count(*) from contacts c where c.ad_id = a.id and c.created_at >= date_from and c.created_at < date_to),
    (select count(*) from appointments p join contacts c on c.id = p.contact_id
      where c.ad_id = a.id and p.created_at >= date_from and p.created_at < date_to and p.status <> 'cancelado'),
    (select count(*) from sales s where s.ad_id = a.id and s.sold_at >= date_from and s.sold_at < date_to),
    (select coalesce(sum(s.amount), 0) from sales s where s.ad_id = a.id and s.sold_at >= date_from and s.sold_at < date_to)
  from ads a
  where a.client_id = target
  order by 6 desc, 3 desc;
$$;

-- Quem espera resposta da equipe agora: conversa com humano cuja última mensagem é do cliente.
create or replace function public.waiting_reply(target uuid)
returns table (conversation_id uuid, contact_id uuid, contact_name text, channel text, since timestamptz, last_text text)
language sql stable set search_path = public as $$
  select c.id, ct.id, coalesce(ct.name, 'Sem nome'), ch.kind, lm.created_at, lm.body
  from conversations c
  join contacts ct on ct.id = c.contact_id
  join channels ch on ch.id = c.channel_id
  join lateral (select m.direction, m.created_at, m.body from messages m where m.conversation_id = c.id order by m.created_at desc, m.id desc limit 1) lm on true
  where c.client_id = target and c.status = 'humano' and lm.direction = 'in'
  order by lm.created_at;
$$;

-- "Com quem falar hoje": lista curta de oportunidades, com o motivo.
create or replace function public.talk_today(target uuid, now_at timestamptz default now())
returns table (contact_id uuid, contact_name text, reason text, detail text, priority int)
language sql stable set search_path = public as $$
  with tz as (select timezone from clients where id = target),
  tomorrow as (
    select (date_trunc('day', now_at at time zone tz.timezone) + interval '1 day') at time zone tz.timezone as d0,
           (date_trunc('day', now_at at time zone tz.timezone) + interval '2 day') at time zone tz.timezone as d1
    from tz
  ),
  items as (
    -- Amanhã e ainda não confirmou.
    select p.contact_id, 'confirmar' as reason,
      coalesce(o.name, 'Atendimento') || ' amanhã às ' || to_char(p.starts_at at time zone (select timezone from tz), 'HH24:MI') as detail, 1 as priority
    from appointments p left join offerings o on o.id = p.offering_id, tomorrow
    where p.client_id = target and p.status = 'marcado' and p.starts_at >= tomorrow.d0 and p.starts_at < tomorrow.d1
    union all
    -- Faltou nos últimos 7 dias e não remarcou.
    select p.contact_id, 'faltou', 'Faltou em ' || to_char(p.starts_at at time zone (select timezone from tz), 'DD/MM'), 2
    from appointments p
    where p.client_id = target and p.status = 'faltou' and p.starts_at >= now_at - interval '7 days' and p.starts_at < now_at
      and not exists (select 1 from appointments q where q.contact_id = p.contact_id and q.starts_at > now_at and q.status in ('marcado', 'confirmado'))
    union all
    -- Pediu informação nos últimos 7 dias e não agendou.
    select ct.id, 'sem_agendamento', 'Conversou em ' || to_char(ct.last_message_at at time zone (select timezone from tz), 'DD/MM') || ' e não agendou', 3
    from contacts ct
    where ct.client_id = target and ct.opted_out_at is null
      and ct.last_message_at >= now_at - interval '7 days' and ct.last_message_at < now_at - interval '1 day'
      and 'interessado' = any (ct.tags)
      and not exists (select 1 from appointments q where q.contact_id = ct.id and q.created_at >= ct.last_message_at - interval '1 day')
    union all
    -- Deu nota baixa na pesquisa nos últimos 7 dias.
    select n.contact_id, 'insatisfeito', 'Deu nota ' || n.score || ' na pesquisa', 0
    from nps_responses n
    where n.client_id = target and n.score <= 6 and n.created_at >= now_at - interval '7 days' and n.contact_id is not null
  )
  select distinct on (i.contact_id) i.contact_id, coalesce(c.name, 'Sem nome'), i.reason, i.detail, i.priority
  from items i join contacts c on c.id = i.contact_id
  order by i.contact_id, i.priority;
$$;

-- Nota de maturidade do Cérebro (0 a 100) e o que falta, calculada num lugar só.
create or replace function public.brain_maturity(target uuid)
returns jsonb language sql stable set search_path = public as $$
  with req(key, label, weight) as (values
    ('sobre', 'Conte o que a empresa faz', 2), ('horarios', 'Cadastre o horário de funcionamento', 2),
    ('endereco', 'Informe o endereço e como chegar', 1), ('pagamento', 'Diga as formas de pagamento', 1),
    ('tom', 'Defina o jeito de falar da atendente', 2), ('cancelamento', 'Cadastre a política de cancelamento', 2),
    ('limites', 'Diga o que a IA nunca deve prometer', 2), ('diferenciais', 'Conte por que escolher vocês', 1)
  ),
  answered as (
    select r.key, r.label, r.weight,
      exists (select 1 from brain_items b where b.client_id = target and b.key = r.key and b.approved and length(trim(b.answer)) >= 3) as ok
    from req r
  ),
  extras as (
    select
      (select count(*) from brain_items where client_id = target and layer = 'faq' and approved) as faqs,
      (select count(*) from offerings where client_id = target and active) as offerings,
      (select count(*) from brain_documents where client_id = target and active and status = 'pronto') as documents,
      (select count(*) from brain_pending where client_id = target and status = 'aberta') as pending
  ),
  score as (
    select
      coalesce((select sum(weight) filter (where ok) from answered), 0) * 70.0 / (select sum(weight) from answered)
      + least(e.faqs, 10) * 1.5 + case when e.offerings > 0 then 10 else 0 end + least(e.documents, 1) * 5 as value
    from extras e
  )
  select jsonb_build_object(
    'score', least(100, round(coalesce((select value from score), 0)))::int,
    'faqs', e.faqs, 'offerings', e.offerings, 'documents', e.documents, 'pending', e.pending,
    'next_steps', (
      select coalesce(jsonb_agg(step), '[]') from (
        select label as step from answered where not ok
        union all select 'Cadastre seus serviços e preços' where e.offerings = 0
        union all select 'Responda as perguntas que a IA não soube (' || e.pending || ')' where e.pending > 0
        union all select 'Aprove pelo menos 10 perguntas frequentes' where e.faqs < 10
        union all select 'Envie um documento (tabela de preços, regulamento)' where e.documents = 0
        limit 5
      ) s
    )
  )
  from extras e;
$$;

-- Uso de IA no dia (para o teto de gasto diário por empresa).
create or replace function public.ai_spend_today(target uuid, now_at timestamptz default now())
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'cost_micros', coalesce(sum(u.cost_micros), 0),
    'calls', count(*),
    'budget_cents', (select daily_ai_budget_cents from clients where id = target)
  )
  from ai_usage u, clients c
  where c.id = target and u.client_id = target
    and u.created_at >= (date_trunc('day', now_at at time zone c.timezone)) at time zone c.timezone;
$$;
