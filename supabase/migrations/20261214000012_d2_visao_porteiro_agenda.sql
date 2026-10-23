-- D2 (plano: docs/PLANO_M3_D2_LEITURA_AGENDA.md, opção γ): a leitura de fatos e agregados da Agenda passa a exigir permissão e módulo, SEM reescrever as funções como definer.
--
-- Hoje as 14 funções de leitura e a view contact_crm leem appointments direto, como o chamador (invoker): quem é da empresa lê tudo, com a Agenda ligada ou desligada.
-- Aqui elas passam a ler private.agenda_appointments, uma visão "porteiro" que devolve agendamentos só para:
--   * a equipe Naya (is_staff());
--   * o servidor (role service_role: assistente, MCP, agendador público e resumo diário continuam como hoje, protegidos pelos gates da aplicação) e sessões de manutenção
--     sem SET ROLE (role 'none': editor SQL, cron, migrações), que já ignoravam a RLS. A API sempre faz SET ROLE (anon, authenticated ou service_role), então quem usa a API nunca cai aqui;
--   * quem tem agenda, radar, clientes, campanhas ou relatórios na empresa E a Agenda permitida no módulo (module_allowed: off e shadow liberam; on bloqueia desligada ou vencida).
-- Sem permissão ou com o módulo desligado em enforcement = on, a visão devolve zero linhas e as funções devolvem NEUTRO (zero, vazio), nunca erro.
--
-- O resto de cada função não muda: continuam invoker, com a RLS das outras tabelas (conversas, NPS, contatos, vendas). Troca puramente textual: "appointments" -> "private.agenda_appointments".
--
-- O schema private NÃO está exposto na API REST (api.schemas = public e graphql_public), então a visão não aparece em /rest/v1; só as funções e a view invoker a usam.
-- A visão pertence ao dono das tabelas (ignora a RLS de appointments), por isso o filtro de quem pode ler está nela, calculado uma vez por consulta (initplan), não por linha.
--
-- Guarda própria em free_professionals: ela é DISPONIBILIDADE, não fato; "zero agendamentos" faria todo profissional parecer livre. Sem agenda (ou com o módulo desligado)
-- ela devolve lista vazia; o servidor e a equipe Naya seguem como hoje.
--
-- Limite conhecido: a visão lista as colunas de appointments de hoje (select a.*); uma coluna nova só aparece nela se a visão for recriada.
--
-- Rollback (testado em tests/integration/f57-d2-visao-porteiro.test.ts): supabase/rollbacks/20261214000012_d2_visao_porteiro_agenda.down.sql
--   (recria as 14 funções e a view com o texto anterior e remove a visão e o schema private).

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- Duas funções SECURITY DEFINER no schema private (fora da API). As funções chamadas dentro de uma visão ou de uma função invoker são checadas contra QUEM CONSULTA, e em
-- produção authenticated executa can_use_module mas não module_allowed, enquanto service_role faz o contrário; uma função do dono, chamada só por aqui, evita mexer nesses grants.
create function private.agenda_clients() returns setof uuid
language sql stable security definer set search_path = public as $$
  select f.c from (
    select perm_clients('agenda') as c union select perm_clients('radar') union select perm_clients('clientes')
    union select perm_clients('campanhas') union select perm_clients('relatorios')
  ) f where module_allowed(f.c, 'agenda')
$$;

-- Guarda da disponibilidade (free_professionals): servidor, sessão sem SET ROLE, equipe Naya, ou quem tem a permissão agenda com a Agenda permitida.
create function private.agenda_livre_para(target uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(current_setting('role', true), 'none') in ('none', 'service_role')
    or is_staff() or (has_perm(target, 'agenda') and module_allowed(target, 'agenda'))
$$;

revoke all on function private.agenda_clients() from public, anon;
revoke all on function private.agenda_livre_para(uuid) from public, anon;
grant execute on function private.agenda_clients() to authenticated, service_role;
grant execute on function private.agenda_livre_para(uuid) to authenticated, service_role;

create view private.agenda_appointments with (security_invoker = false) as
select a.* from public.appointments a
where coalesce(current_setting('role', true), 'none') in ('none', 'service_role')
   or (select public.is_staff())
   or a.client_id = any (array(select private.agenda_clients()));
revoke all on private.agenda_appointments from public, anon;
grant select on private.agenda_appointments to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ads_return(target uuid, date_from timestamp with time zone, date_to timestamp with time zone)
 RETURNS TABLE(ad_id uuid, name text, contacts bigint, booked bigint, sales bigint, revenue numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select a.id, coalesce(a.name, 'Anúncio ' || a.external_id),
    (select count(*) from contacts c where c.ad_id = a.id and c.created_at >= date_from and c.created_at < date_to),
    (select count(*) from private.agenda_appointments p join contacts c on c.id = p.contact_id
      where c.ad_id = a.id and p.created_at >= date_from and p.created_at < date_to and p.status <> 'cancelado'),
    (select count(*) from sales s where s.ad_id = a.id and s.sold_at >= date_from and s.sold_at < date_to),
    (select coalesce(sum(s.amount), 0) from sales s where s.ad_id = a.id and s.sold_at >= date_from and s.sold_at < date_to)
  from ads a
  where a.client_id = target
  order by 3 desc, 4 desc;
$function$;

CREATE OR REPLACE FUNCTION public.alerts(target uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'waiting', (select count(*) from public.waiting_reply(target)),
    'detractors', (select count(*) from nps_responses where client_id = target and score <= 6 and replied_at is null and created_at > now() - interval '30 days'),
    'brain_pending', (select count(*) from brain_pending where client_id = target and status = 'aberta'),
    'unconfirmed_tomorrow', (select count(*) from public.talk_today(target) where reason = 'confirmar'),
    'team_tasks', (select count(*) from crm_tasks where client_id = target and kind = 'contato_equipe' and status = 'fila'),
    'rewards', (select count(*) from referral_rewards where client_id = target and status = 'liberado'),
    'pending_approval', (select count(*) from private.agenda_appointments where client_id = target and status = 'pendente'),
    'ai_budget_pct', (select case when (b ->> 'budget_cents')::int > 0 then round((b ->> 'cost_micros')::numeric / 10000 / (b ->> 'budget_cents')::numeric, 2) end from (select public.ai_spend_today(target) as b) x)
  );
$function$;

CREATE OR REPLACE FUNCTION public.booking_demand(target uuid, date_from timestamp with time zone, date_to timestamp with time zone)
 RETURNS TABLE(dow integer, hour integer, bookings bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select extract(dow from starts_at at time zone 'America/Sao_Paulo')::int,
         extract(hour from starts_at at time zone 'America/Sao_Paulo')::int,
         count(*)
  from private.agenda_appointments
  where client_id = target and status <> 'cancelado' and starts_at >= date_from and starts_at < date_to
  group by 1, 2;
$function$;

CREATE OR REPLACE FUNCTION public.contact_journey(contact uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('step', step, 'at', at) order by at), '[]'::jsonb)
  from (
    select 'Iniciou uma conversa' as step, c.created_at as at from contacts c where c.id = contact
    union all
    select 'Agendou', min(a.created_at) from private.agenda_appointments a where a.contact_id = contact
    union all
    select 'Compareceu', min(a.starts_at) from private.agenda_appointments a where a.contact_id = contact and a.status = 'compareceu'
    union all
    select 'Comprou', min(s.sold_at) from sales s where s.contact_id = contact
  ) x
  where at is not null;
$function$;

CREATE OR REPLACE FUNCTION public.contact_summary(contact uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'visits', (select count(*) from private.agenda_appointments where contact_id = contact and status = 'compareceu'),
    'no_shows', (select count(*) from private.agenda_appointments where contact_id = contact and status = 'faltou'),
    'sales', (select count(*) from sales where contact_id = contact),
    'revenue', (select coalesce(sum(amount), 0) from sales where contact_id = contact),
    'ticket', (select case when count(*) > 0 then round(sum(amount) / count(*), 2) end from sales where contact_id = contact),
    'last_visit', (select max(starts_at) from private.agenda_appointments where contact_id = contact and status = 'compareceu'),
    'next_appointment', (select min(starts_at) from private.agenda_appointments where contact_id = contact and status in ('marcado', 'confirmado') and starts_at > now()),
    'last_nps', (select score from nps_responses where contact_id = contact order by created_at desc limit 1)
  );
$function$;

CREATE OR REPLACE FUNCTION public.free_professionals(target uuid, period_start timestamp with time zone, period_end timestamp with time zone)
 RETURNS TABLE(professional_id uuid, name text, role text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select p.id, p.name, p.role from professionals p
  where p.client_id = target and p.active
    and private.agenda_livre_para(target)
    and not exists (select 1 from private.agenda_appointments a where a.professional_id = p.id and a.status <> 'cancelado'
      and tstzrange(a.starts_at, a.ends_at) && tstzrange(period_start, period_end))
    and not exists (select 1 from booking_holds h where h.professional_id = p.id and h.expires_at > now()
      and tstzrange(h.starts_at, h.ends_at) && tstzrange(period_start, period_end))
  order by p.name;
$function$;

CREATE OR REPLACE FUNCTION public.panel_summary(target uuid, date_from timestamp with time zone, date_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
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
    'ai_only', (select count(*) from conv where handoff_at is null and not staff_replied),
    'ai_only_rate', (select case when count(*) > 0 then round(count(*) filter (where handoff_at is null and not staff_replied)::numeric / count(*), 4) end from conv),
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

CREATE OR REPLACE FUNCTION public.report_series(target uuid, date_from timestamp with time zone, date_to timestamp with time zone, grain text DEFAULT 'day'::text)
 RETURNS TABLE(bucket text, conversations bigint, new_contacts bigint, booked bigint, attended bigint, sales bigint, revenue numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with b as (
    select to_char(g, case when grain = 'month' then 'YYYY-MM' else 'YYYY-MM-DD' end) as k
    from generate_series(
      date_trunc(case when grain = 'month' then 'month' else 'day' end, date_from at time zone 'America/Sao_Paulo'),
      (date_to at time zone 'America/Sao_Paulo') - interval '1 second',
      case when grain = 'month' then interval '1 month' else interval '1 day' end) g
  ),
  fmt as (select case when grain = 'month' then 'YYYY-MM' else 'YYYY-MM-DD' end as f)
  select b.k,
    (select count(distinct m.conversation_id) from messages m, fmt where m.client_id = target and m.created_at >= date_from and m.created_at < date_to and to_char(m.created_at at time zone 'America/Sao_Paulo', fmt.f) = b.k),
    (select count(*) from contacts c, fmt where c.client_id = target and c.created_at >= date_from and c.created_at < date_to and to_char(c.created_at at time zone 'America/Sao_Paulo', fmt.f) = b.k),
    (select count(*) from private.agenda_appointments a, fmt where a.client_id = target and a.status <> 'cancelado' and a.created_at >= date_from and a.created_at < date_to and to_char(a.created_at at time zone 'America/Sao_Paulo', fmt.f) = b.k),
    (select count(*) from private.agenda_appointments a, fmt where a.client_id = target and a.status = 'compareceu' and a.starts_at >= date_from and a.starts_at < date_to and to_char(a.starts_at at time zone 'America/Sao_Paulo', fmt.f) = b.k),
    (select count(*) from sales s, fmt where s.client_id = target and s.sold_at >= date_from and s.sold_at < date_to and to_char(s.sold_at at time zone 'America/Sao_Paulo', fmt.f) = b.k),
    (select coalesce(sum(s.amount), 0) from sales s, fmt where s.client_id = target and s.sold_at >= date_from and s.sold_at < date_to and to_char(s.sold_at at time zone 'America/Sao_Paulo', fmt.f) = b.k)
  from b order by b.k;
$function$;

CREATE OR REPLACE FUNCTION public.report_customers(target uuid, date_from timestamp with time zone, date_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with active as (
    select distinct contact_id from sales where client_id = target and sold_at >= date_from and sold_at < date_to and contact_id is not null
    union
    select distinct contact_id from private.agenda_appointments where client_id = target and status = 'compareceu' and starts_at >= date_from and starts_at < date_to
  )
  select jsonb_build_object(
    'base', (select count(*) from contacts where client_id = target and created_at < date_to),
    'new', (select count(*) from contacts where client_id = target and created_at >= date_from and created_at < date_to),
    'active', (select count(*) from active),
    'returned', (select count(*) from active a where exists (select 1 from sales s where s.contact_id = a.contact_id and s.sold_at < date_from)
      or exists (select 1 from private.agenda_appointments x where x.contact_id = a.contact_id and x.status = 'compareceu' and x.starts_at < date_from)),
    'gone', (select count(*) from contacts c where c.client_id = target
      and exists (select 1 from sales s where s.contact_id = c.id)
      and not exists (select 1 from sales s where s.contact_id = c.id and s.sold_at >= date_to - interval '90 days'))
  );
$function$;

CREATE OR REPLACE FUNCTION public.report_offerings(target uuid, date_from timestamp with time zone, date_to timestamp with time zone)
 RETURNS TABLE(name text, total bigint, attended bigint, no_show bigint, revenue numeric, avg_price numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select o.name,
    (select count(*) from private.agenda_appointments a where a.offering_id = o.id and a.starts_at >= date_from and a.starts_at < date_to),
    (select count(*) from private.agenda_appointments a where a.offering_id = o.id and a.status = 'compareceu' and a.starts_at >= date_from and a.starts_at < date_to),
    (select count(*) from private.agenda_appointments a where a.offering_id = o.id and a.status = 'faltou' and a.starts_at >= date_from and a.starts_at < date_to),
    (select coalesce(sum(s.amount), 0) from sales s where s.offering_id = o.id and s.sold_at >= date_from and s.sold_at < date_to),
    (select round(avg(s.amount), 2) from sales s where s.offering_id = o.id and s.sold_at >= date_from and s.sold_at < date_to)
  from offerings o where o.client_id = target
  order by 5 desc, 3 desc;
$function$;

CREATE OR REPLACE FUNCTION public.report_professionals(target uuid, date_from timestamp with time zone, date_to timestamp with time zone)
 RETURNS TABLE(name text, total bigint, attended bigint, no_show bigint, canceled bigint, no_show_rate numeric, revenue numeric, nps_avg numeric, nps_responses bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select p.name,
    count(a.id),
    count(a.id) filter (where a.status = 'compareceu'),
    count(a.id) filter (where a.status = 'faltou'),
    count(a.id) filter (where a.status = 'cancelado'),
    case when count(a.id) filter (where a.status in ('compareceu', 'faltou')) > 0
      then round(count(a.id) filter (where a.status = 'faltou')::numeric / count(a.id) filter (where a.status in ('compareceu', 'faltou')), 4) end,
    (select coalesce(sum(s.amount), 0) from sales s join private.agenda_appointments x on x.id = s.appointment_id where x.professional_id = p.id and s.sold_at >= date_from and s.sold_at < date_to),
    (select round(avg(n.score), 1) from nps_responses n where n.professional_id = p.id and n.created_at >= date_from and n.created_at < date_to),
    (select count(*) from nps_responses n where n.professional_id = p.id and n.created_at >= date_from and n.created_at < date_to)
  from professionals p
  left join private.agenda_appointments a on a.professional_id = p.id and a.starts_at >= date_from and a.starts_at < date_to
  where p.client_id = target
  group by p.id, p.name
  order by 7 desc, 2 desc;
$function$;

CREATE OR REPLACE FUNCTION public.report_top_customers(target uuid, date_from timestamp with time zone, date_to timestamp with time zone, lim integer DEFAULT 10)
 RETURNS TABLE(contact_id uuid, name text, visits bigint, purchases bigint, revenue numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select c.id, coalesce(c.name, 'Sem nome'),
    (select count(*) from private.agenda_appointments a where a.contact_id = c.id and a.status = 'compareceu' and a.starts_at >= date_from and a.starts_at < date_to),
    count(s.id), coalesce(sum(s.amount), 0)
  from contacts c join sales s on s.contact_id = c.id and s.sold_at >= date_from and s.sold_at < date_to
  where c.client_id = target
  group by c.id, c.name
  order by 5 desc
  limit greatest(1, least(lim, 500));
$function$;

CREATE OR REPLACE FUNCTION public.report_top_visitors(target uuid, date_from timestamp with time zone, date_to timestamp with time zone, lim integer DEFAULT 10)
 RETURNS TABLE(contact_id uuid, name text, visits bigint, no_shows bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select c.id, coalesce(c.name, 'Sem nome'),
    count(a.id) filter (where a.status = 'compareceu'),
    count(a.id) filter (where a.status = 'faltou')
  from contacts c join private.agenda_appointments a on a.contact_id = c.id and a.starts_at >= date_from and a.starts_at < date_to
  where c.client_id = target
  group by c.id, c.name
  having count(a.id) filter (where a.status = 'compareceu') > 0
  order by 3 desc, 2
  limit greatest(1, least(lim, 500));
$function$;

CREATE OR REPLACE FUNCTION public.service_dashboard(target uuid, date_from timestamp with time zone, date_to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with conv as (
    select v.id, v.status, v.handoff_at, v.closed_at, v.assignee, v.department_id, ch.kind as channel,
      (select min(m.created_at) from messages m where m.conversation_id = v.id and m.direction = 'in' and m.created_at >= date_from and m.created_at < date_to) as first_in
    from conversations v join channels ch on ch.id = v.channel_id
    where v.client_id = target
  ),
  c as (
    select conv.*,
      (select min(m.created_at) from messages m where m.conversation_id = conv.id and m.direction = 'out' and m.author in ('ia', 'equipe') and m.created_at >= conv.first_in) as first_out,
      (select m.author from messages m where m.conversation_id = conv.id and m.direction = 'out' and m.author in ('ia', 'equipe') and m.created_at >= conv.first_in order by m.created_at limit 1) as first_out_by,
      (select min(m.created_at) from messages m where m.conversation_id = conv.id and m.author = 'equipe' and m.created_at >= coalesce(conv.handoff_at, conv.first_in)) as first_staff,
      exists (select 1 from messages m where m.conversation_id = conv.id and m.author = 'equipe' and m.created_at >= date_from and m.created_at < date_to) as staff_replied
    from conv where first_in is not null
  ),
  secs as (select c.*, extract(epoch from first_out - first_in) as resp_s, extract(epoch from first_staff - handoff_at) as wait_s, extract(epoch from closed_at - handoff_at) as handle_s from c),
  who as (
    select s.*, case when s.handoff_at is null and not s.staff_replied then 'ia' else 'equipe' end as handled_by from secs s
  ),
  nps as (
    select n.score, v.assignee, v.department_id, (v.handoff_at is null and v.assignee is null) as by_ai
    from nps_responses n left join conversations v on v.id = n.conversation_id
    where n.client_id = target and n.created_at >= date_from and n.created_at < date_to
  ),
  nps_calc(label, kind, n, nps) as (
    select 'Naya (IA)', 'ia', count(*), round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / nullif(count(*), 0)) from nps where by_ai
    union all
    select coalesce(m.name, 'Equipe'), 'atendente', count(*), round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*))
    from nps join members m on m.user_id = nps.assignee and m.client_id = target where nps.assignee is not null group by m.name
  ),
  appt as (
    select source, count(*) as n from private.agenda_appointments where client_id = target and created_at >= date_from and created_at < date_to and status <> 'cancelado' group by source
  )
  select jsonb_build_object(
    'conversations', (select count(*) from c),
    'answered', (select count(*) from c where first_out is not null),
    'answered_rate', (select case when count(*) > 0 then round(count(*) filter (where first_out is not null)::numeric / count(*), 4) end from c),
    'by_ai', (select count(*) from who where handled_by = 'ia'),
    'by_team', (select count(*) from who where handled_by = 'equipe'),
    'avg_first_response_s', (select round(avg(resp_s)) from secs where resp_s is not null),
    'avg_first_response_ai_s', (select round(avg(resp_s)) from secs where first_out_by = 'ia'),
    'avg_first_response_team_s', (select round(avg(resp_s)) from secs where first_out_by = 'equipe'),
    'handoffs', (select count(*) from c where handoff_at >= date_from and handoff_at < date_to),
    'avg_wait_team_s', (select round(avg(wait_s)) from secs where wait_s is not null and handoff_at >= date_from and handoff_at < date_to),
    'avg_handling_s', (select round(avg(handle_s)) from secs where handle_s is not null and handoff_at >= date_from and handoff_at < date_to),
    'booked_ai', coalesce((select n from appt where source = 'ia'), 0),
    'booked_team', coalesce((select n from appt where source = 'equipe'), 0),
    'booked_online', coalesce((select n from appt where source = 'online'), 0),
    'by_channel', coalesce((select jsonb_agg(jsonb_build_object('channel', channel, 'conversations', n, 'answered', a, 'by_ai', ai) order by n desc)
      from (select channel, count(*) as n, count(*) filter (where first_out is not null) as a, count(*) filter (where handled_by = 'ia') as ai from who group by channel) x), '[]'),
    'by_attendant', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'conversations', n, 'avg_first_response_s', fr, 'avg_wait_s', w, 'avg_handling_s', h,
        'closed', cl, 'booked', bk, 'nps', nps, 'nps_responses', nr) order by n desc)
      from (select coalesce(m.name, 'Equipe') as name, count(*) as n, round(avg(extract(epoch from s.first_staff - coalesce(s.handoff_at, s.first_in)))) as fr,
              round(avg(s.wait_s)) as w, round(avg(s.handle_s)) as h,
              (select count(*) from conversations cv where cv.client_id = target and cv.closed_by_name = m.name and cv.closed_at >= date_from and cv.closed_at < date_to) as cl,
              (select count(*) from private.agenda_appointments ap where ap.client_id = target and ap.created_by_name = m.name and ap.source = 'equipe'
                 and ap.created_at >= date_from and ap.created_at < date_to and ap.status <> 'cancelado') as bk,
              (select nc.nps from nps_calc nc where nc.kind = 'atendente' and nc.label = coalesce(m.name, 'Equipe')) as nps,
              (select nc.n from nps_calc nc where nc.kind = 'atendente' and nc.label = coalesce(m.name, 'Equipe')) as nr
            from secs s join members m on m.user_id = s.assignee and m.client_id = target group by m.name) x), '[]'),
    'by_department', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'conversations', n, 'avg_wait_s', w, 'avg_handling_s', h, 'nps', nps, 'nps_responses', nr) order by n desc)
      from (select d.name, count(*) as n, round(avg(s.wait_s)) as w, round(avg(s.handle_s)) as h,
              (select round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / nullif(count(*), 0)) from nps where nps.department_id = d.id) as nps,
              (select count(*) from nps where nps.department_id = d.id) as nr
            from secs s join departments d on d.id = s.department_id group by d.id, d.name) x), '[]'),
    'nps_ai', (select nps from nps_calc where kind = 'ia'),
    'nps_ai_responses', (select n from nps_calc where kind = 'ia'),
    'nps_team', (select round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / nullif(count(*), 0)) from nps where not by_ai),
    'nps_team_responses', (select count(*) from nps where not by_ai)
  );
$function$;

CREATE OR REPLACE FUNCTION public.talk_today(target uuid, now_at timestamp with time zone DEFAULT now())
 RETURNS TABLE(contact_id uuid, contact_name text, reason text, detail text, priority integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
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
    from private.agenda_appointments p left join offerings o on o.id = p.offering_id, tomorrow
    where p.client_id = target and p.status = 'marcado' and p.starts_at >= tomorrow.d0 and p.starts_at < tomorrow.d1
    union all
    -- Faltou nos últimos 7 dias e não remarcou.
    select p.contact_id, 'faltou', 'Faltou em ' || to_char(p.starts_at at time zone (select timezone from tz), 'DD/MM'), 2
    from private.agenda_appointments p
    where p.client_id = target and p.status = 'faltou' and p.starts_at >= now_at - interval '7 days' and p.starts_at < now_at
      and not exists (select 1 from private.agenda_appointments q where q.contact_id = p.contact_id and q.starts_at > now_at and q.status in ('marcado', 'confirmado'))
    union all
    -- Pediu informação nos últimos 7 dias e não agendou.
    select ct.id, 'sem_agendamento', 'Conversou em ' || to_char(ct.last_message_at at time zone (select timezone from tz), 'DD/MM') || ' e não agendou', 3
    from contacts ct
    where ct.client_id = target and ct.opted_out_at is null
      and ct.last_message_at >= now_at - interval '7 days' and ct.last_message_at < now_at - interval '1 day'
      and 'interessado' = any (ct.tags)
      and not exists (select 1 from private.agenda_appointments q where q.contact_id = ct.id and q.created_at >= ct.last_message_at - interval '1 day')
    union all
    -- Deu nota baixa na pesquisa nos últimos 7 dias.
    select n.contact_id, 'insatisfeito', 'Deu nota ' || n.score || ' na pesquisa', 0
    from nps_responses n
    where n.client_id = target and n.score <= 6 and n.created_at >= now_at - interval '7 days' and n.contact_id is not null
  )
  select distinct on (i.contact_id) i.contact_id, coalesce(c.name, 'Sem nome'), i.reason, i.detail, i.priority
  from items i join contacts c on c.id = i.contact_id
  order by i.contact_id, i.priority;
$function$;

create or replace view public.contact_crm with (security_invoker = true) as
WITH base AS (
         SELECT c.id,
            c.client_id,
            c.name,
            c.phone,
            c.email,
            c.source,
            c.ad_id,
            c.tags,
            c.consent_at,
            c.consent_channel,
            c.opted_out_at,
            c.last_message_at,
            c.created_at,
            c.birthday,
            c.assigned_to,
            c.temperature,
            c.notes,
            c.cep,
            c.street,
            c.street_number,
            c.complement,
            c.neighborhood,
            c.city,
            c.pipeline_stage,
            c.cpf,
            ( SELECT ci.channel_kind
                   FROM contact_identities ci
                  WHERE ci.contact_id = c.id
                  ORDER BY ci.created_at
                 LIMIT 1) AS channel,
            ( SELECT count(*) AS count
                   FROM sales s
                  WHERE s.contact_id = c.id) AS purchases,
            ( SELECT COALESCE(sum(s.amount), 0::numeric) AS "coalesce"
                   FROM sales s
                  WHERE s.contact_id = c.id) AS revenue,
            ( SELECT max(s.sold_at) AS max
                   FROM sales s
                  WHERE s.contact_id = c.id) AS last_purchase_at,
            ( SELECT max(a.starts_at) AS max
                   FROM private.agenda_appointments a
                  WHERE a.contact_id = c.id AND a.status = 'compareceu'::text) AS last_attended_at,
            ( SELECT min(a.starts_at) AS min
                   FROM private.agenda_appointments a
                  WHERE a.contact_id = c.id AND (a.status = ANY (ARRAY['marcado'::text, 'confirmado'::text])) AND a.starts_at > now()) AS next_appointment_at,
            ( SELECT a.status
                   FROM private.agenda_appointments a
                  WHERE a.contact_id = c.id AND a.starts_at <= now() AND (a.status = ANY (ARRAY['compareceu'::text, 'faltou'::text, 'cancelado'::text]))
                  ORDER BY a.starts_at DESC
                 LIMIT 1) AS last_appt_status,
            ( SELECT max(a.starts_at) AS max
                   FROM private.agenda_appointments a
                  WHERE a.contact_id = c.id AND a.starts_at <= now()) AS last_appt_at,
            ( SELECT count(*) AS count
                   FROM private.agenda_appointments a
                  WHERE a.contact_id = c.id AND a.status = 'compareceu'::text) AS visit_count,
            (EXISTS ( SELECT 1
                   FROM conversations v
                  WHERE v.contact_id = c.id AND v.status <> 'encerrada'::text AND (( SELECT m.direction
                           FROM messages m
                          WHERE m.conversation_id = v.id
                          ORDER BY m.created_at DESC, m.id DESC
                         LIMIT 1)) = 'in'::text)) AS awaiting_reply,
            n.id AS nps_response_id,
            n.score AS nps_score,
            n.comment AS nps_comment,
            n.created_at AS nps_answered_at,
            n.replied_at AS nps_replied_at
           FROM contacts c
             LEFT JOIN LATERAL ( SELECT x.id,
                    x.client_id,
                    x.contact_id,
                    x.conversation_id,
                    x.score,
                    x.comment,
                    x.created_at,
                    x.channel,
                    x.professional_id,
                    x.appointment_id,
                    x.review_requested_at,
                    x.review_clicked_at,
                    x.reply_text,
                    x.reply_channel,
                    x.replied_at,
                    x.replied_by_name
                   FROM nps_responses x
                  WHERE x.contact_id = c.id
                  ORDER BY x.created_at DESC
                 LIMIT 1) n ON true
          WHERE c.merged_into IS NULL
        ), calc AS (
         SELECT b.id,
            b.client_id,
            b.name,
            b.phone,
            b.email,
            b.source,
            b.ad_id,
            b.tags,
            b.consent_at,
            b.consent_channel,
            b.opted_out_at,
            b.last_message_at,
            b.created_at,
            b.birthday,
            b.assigned_to,
            b.temperature,
            b.notes,
            b.cep,
            b.street,
            b.street_number,
            b.complement,
            b.neighborhood,
            b.city,
            b.pipeline_stage,
            b.cpf,
            b.channel,
            b.purchases,
            b.revenue,
            b.last_purchase_at,
            b.last_attended_at,
            b.next_appointment_at,
            b.last_appt_status,
            b.last_appt_at,
            b.visit_count,
            b.awaiting_reply,
            b.nps_response_id,
            b.nps_score,
            b.nps_comment,
            b.nps_answered_at,
            b.nps_replied_at,
            GREATEST(b.last_message_at, b.last_appt_at) AS last_activity,
                CASE
                    WHEN b.birthday IS NULL THEN NULL::integer
                    ELSE make_date(EXTRACT(year FROM (now() AT TIME ZONE 'America/Sao_Paulo'::text))::integer +
                    CASE
                        WHEN to_char(b.birthday::timestamp with time zone, 'MMDD'::text) < to_char((now() AT TIME ZONE 'America/Sao_Paulo'::text), 'MMDD'::text) THEN 1
                        ELSE 0
                    END, EXTRACT(month FROM b.birthday)::integer, LEAST(EXTRACT(day FROM b.birthday)::integer, 28 +
                    CASE
                        WHEN EXTRACT(month FROM b.birthday) = 2::numeric THEN 0
                        ELSE 3
                    END)) - (now() AT TIME ZONE 'America/Sao_Paulo'::text)::date
                END AS days_to_birthday
           FROM base b
        )
 SELECT id,
    client_id,
    name,
    phone,
    email,
    channel,
    tags,
    assigned_to,
    birthday,
    notes,
    opted_out_at IS NOT NULL AS opt_out,
    purchases,
    revenue,
    last_activity,
        CASE
            WHEN last_activity IS NULL THEN NULL::integer
            ELSE floor(EXTRACT(epoch FROM now() - last_activity) / 86400::numeric)::integer
        END AS days_since_activity,
        CASE
            WHEN last_purchase_at IS NULL THEN NULL::integer
            ELSE floor(EXTRACT(epoch FROM now() - last_purchase_at) / 86400::numeric)::integer
        END AS days_since_purchase,
        CASE
            WHEN last_attended_at IS NULL THEN NULL::integer
            ELSE floor(EXTRACT(epoch FROM now() - last_attended_at) / 86400::numeric)::integer
        END AS days_since_attendance,
    days_to_birthday,
    next_appointment_at,
    COALESCE(last_appt_status,
        CASE
            WHEN last_message_at IS NOT NULL THEN 'mensagem'::text
            ELSE NULL::text
        END) AS last_event,
    awaiting_reply,
    COALESCE(pipeline_stage,
        CASE
            WHEN 'perdido'::text = ANY (tags) THEN 'perdido'::text
            WHEN next_appointment_at IS NOT NULL THEN 'agendado'::text
            WHEN visit_count > 0 THEN 'cliente'::text
            WHEN 'interessado'::text = ANY (tags) THEN 'qualificado'::text
            WHEN last_activity < (now() - '60 days'::interval) THEN 'perdido'::text
            WHEN created_at > (now() - '3 days'::interval) THEN 'novo'::text
            ELSE 'follow_up'::text
        END) AS pipeline_stage,
    COALESCE(temperature,
        CASE
            WHEN next_appointment_at IS NOT NULL OR ('interessado'::text = ANY (tags)) AND last_activity > (now() - '3 days'::interval) THEN 'quente'::text
            WHEN last_activity > (now() - '14 days'::interval) THEN 'morno'::text
            ELSE 'frio'::text
        END) AS temperature,
    nps_response_id,
    nps_score,
        CASE
            WHEN nps_score IS NULL THEN NULL::text
            WHEN nps_score >= 9 THEN 'promotor'::text
            WHEN nps_score >= 7 THEN 'passivo'::text
            ELSE 'detrator'::text
        END AS nps_category,
    nps_comment,
    nps_answered_at,
    nps_replied_at,
    visit_count AS visits
   FROM calc;
