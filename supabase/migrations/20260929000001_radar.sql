-- Radar (CRM), como no Motriz: listas de com quem falar, funil, fila de mensagens, filtros próprios e modelos.

-- Dados de relacionamento do cliente.
alter table public.contacts
  add column if not exists birthday date,
  add column if not exists assigned_to text,
  add column if not exists temperature text check (temperature in ('quente', 'morno', 'frio')),
  add column if not exists notes text;

-- Modelos de mensagem: para que servem (além da categoria da Meta), quem editou, ativo.
alter table public.message_templates
  add column if not exists purpose text not null default 'geral',
  add column if not exists active boolean not null default true,
  add column if not exists updated_by text,
  add column if not exists updated_at timestamptz not null default now();
drop policy "alterar" on public.message_templates;
create policy "alterar" on public.message_templates for all
  using (public.has_perm(client_id, 'automacoes') or public.has_perm(client_id, 'radar'))
  with check (public.has_perm(client_id, 'automacoes') or public.has_perm(client_id, 'radar'));

-- Filtros criados pelo negócio.
create table public.crm_filters (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  conditions jsonb not null default '{}',
  message_template text,
  created_by_name text,
  created_at timestamptz not null default now()
);

-- Fila: mensagens para a IA enviar e lembretes para a equipe.
create table public.crm_tasks (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  kind text not null check (kind in ('mensagem_ia', 'contato_equipe')),
  reason text,
  message text,
  status text not null default 'fila' check (status in ('fila', 'enviada', 'feita', 'cancelada')),
  created_by_name text,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  done_by_name text
);
create index crm_tasks_client_idx on public.crm_tasks (client_id, created_at desc);

alter table public.crm_filters enable row level security;
alter table public.crm_tasks enable row level security;
create policy "ver" on public.crm_filters for select using (public.can_access(client_id));
create policy "alterar" on public.crm_filters for all using (public.has_perm(client_id, 'radar')) with check (public.has_perm(client_id, 'radar'));
create policy "ver" on public.crm_tasks for select using (public.has_perm(client_id, 'radar'));
create policy "alterar" on public.crm_tasks for all using (public.has_perm(client_id, 'radar')) with check (public.has_perm(client_id, 'radar'));
select public.add_tenant_keys();

-- Visão do CRM: tudo calculado no banco (fonte única do Radar). Respeita as regras de acesso de quem consulta.
create or replace view public.contact_crm with (security_invoker = true) as
with base as (
  select
    c.*,
    (select ci.channel_kind from contact_identities ci where ci.contact_id = c.id order by ci.created_at limit 1) as channel,
    (select count(*) from sales s where s.contact_id = c.id) as purchases,
    (select coalesce(sum(s.amount), 0) from sales s where s.contact_id = c.id) as revenue,
    (select max(s.sold_at) from sales s where s.contact_id = c.id) as last_purchase_at,
    (select max(a.starts_at) from appointments a where a.contact_id = c.id and a.status = 'compareceu') as last_attended_at,
    (select min(a.starts_at) from appointments a where a.contact_id = c.id and a.status in ('marcado', 'confirmado') and a.starts_at > now()) as next_appointment_at,
    (select a.status from appointments a where a.contact_id = c.id and a.starts_at <= now() and a.status in ('compareceu', 'faltou', 'cancelado') order by a.starts_at desc limit 1) as last_appt_status,
    (select max(a.starts_at) from appointments a where a.contact_id = c.id and a.starts_at <= now()) as last_appt_at,
    exists (
      select 1 from conversations v
      where v.contact_id = c.id and v.status <> 'encerrada'
        and (select m.direction from messages m where m.conversation_id = v.id order by m.created_at desc, m.id desc limit 1) = 'in'
    ) as awaiting_reply,
    n.id as nps_response_id, n.score as nps_score, n.comment as nps_comment, n.created_at as nps_answered_at, n.replied_at as nps_replied_at
  from contacts c
  left join lateral (select * from nps_responses x where x.contact_id = c.id order by x.created_at desc limit 1) n on true
),
calc as (
  select b.*,
    greatest(b.last_message_at, b.last_appt_at) as last_activity,
    case when b.birthday is null then null else
      (make_date(extract(year from now() at time zone 'America/Sao_Paulo')::int + case when to_char(b.birthday, 'MMDD') < to_char(now() at time zone 'America/Sao_Paulo', 'MMDD') then 1 else 0 end,
        extract(month from b.birthday)::int, least(extract(day from b.birthday)::int, 28 + case when extract(month from b.birthday) = 2 then 0 else 3 end))
       - (now() at time zone 'America/Sao_Paulo')::date)
    end as days_to_birthday
  from base b
)
select
  id, client_id, name, phone, email, channel, tags, assigned_to, birthday, notes,
  opted_out_at is not null as opt_out,
  purchases, revenue,
  last_activity,
  case when last_activity is null then null else floor(extract(epoch from now() - last_activity) / 86400)::int end as days_since_activity,
  case when last_purchase_at is null then null else floor(extract(epoch from now() - last_purchase_at) / 86400)::int end as days_since_purchase,
  case when last_attended_at is null then null else floor(extract(epoch from now() - last_attended_at) / 86400)::int end as days_since_attendance,
  days_to_birthday,
  next_appointment_at,
  coalesce(last_appt_status, case when last_message_at is not null then 'mensagem' end) as last_event,
  awaiting_reply,
  case
    when 'perdido' = any (tags) then 'perdido'
    when next_appointment_at is not null then 'agendado'
    when purchases > 0 then 'cliente'
    when 'interessado' = any (tags) then 'qualificado'
    when last_activity < now() - interval '60 days' then 'perdido'
    when created_at > now() - interval '3 days' then 'novo'
    else 'follow_up'
  end as pipeline_stage,
  coalesce(temperature, case
    when next_appointment_at is not null or ('interessado' = any (tags) and last_activity > now() - interval '3 days') then 'quente'
    when last_activity > now() - interval '14 days' then 'morno'
    else 'frio'
  end) as temperature,
  nps_response_id, nps_score,
  case when nps_score is null then null when nps_score >= 9 then 'promotor' when nps_score >= 7 then 'passivo' else 'detrator' end as nps_category,
  nps_comment, nps_answered_at, nps_replied_at
from calc;
