-- Relatórios (como no Motriz): histórico do que foi gerado e as funções de números por seção.
-- Tudo calculado aqui; a tela e o PowerPoint só formatam. Períodos no fuso de São Paulo.

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  title text not null,
  template text,
  period_label text not null,
  date_from date not null,
  date_to date not null,
  sections text[] not null default '{}',
  params jsonb not null default '{}',  -- o pedido (modelo, período, seções), para gerar de novo com números atuais
  doc jsonb not null,                  -- o relatório gerado
  slides jsonb not null,               -- a apresentação (capa e próximos passos editáveis)
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_by_name text,
  updated_at timestamptz
);
create index reports_client_idx on public.reports (client_id, created_at desc);
alter table public.reports enable row level security;
create policy "ver" on public.reports for select using (public.has_perm(client_id, 'relatorios'));
create policy "gerar" on public.reports for insert with check (public.has_perm(client_id, 'relatorios'));
create policy "editar" on public.reports for update using (public.has_perm(client_id, 'relatorios')) with check (public.has_perm(client_id, 'relatorios'));
create policy "excluir" on public.reports for delete using (public.has_perm(client_id, 'equipe') or (created_by = auth.uid() and public.has_perm(client_id, 'relatorios')));

-- Dia a dia (ou mês a mês): conversas, contatos novos, agendamentos marcados, comparecimentos, vendas e faturamento.
create or replace function public.report_series(target uuid, date_from timestamptz, date_to timestamptz, grain text default 'day')
returns table (bucket text, conversations bigint, new_contacts bigint, booked bigint, attended bigint, sales bigint, revenue numeric)
language sql stable set search_path = public as $$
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
    (select count(*) from appointments a, fmt where a.client_id = target and a.status <> 'cancelado' and a.created_at >= date_from and a.created_at < date_to and to_char(a.created_at at time zone 'America/Sao_Paulo', fmt.f) = b.k),
    (select count(*) from appointments a, fmt where a.client_id = target and a.status = 'compareceu' and a.starts_at >= date_from and a.starts_at < date_to and to_char(a.starts_at at time zone 'America/Sao_Paulo', fmt.f) = b.k),
    (select count(*) from sales s, fmt where s.client_id = target and s.sold_at >= date_from and s.sold_at < date_to and to_char(s.sold_at at time zone 'America/Sao_Paulo', fmt.f) = b.k),
    (select coalesce(sum(s.amount), 0) from sales s, fmt where s.client_id = target and s.sold_at >= date_from and s.sold_at < date_to and to_char(s.sold_at at time zone 'America/Sao_Paulo', fmt.f) = b.k)
  from b order by b.k;
$$;

-- Por canal: conversas, quanto a IA resolveu sozinha, transferências, contatos novos, vendas e faturamento dos contatos do canal.
create or replace function public.report_channels(target uuid, date_from timestamptz, date_to timestamptz)
returns table (channel text, conversations bigint, ai_only bigint, ai_only_rate numeric, handoffs bigint, new_contacts bigint, sales bigint, revenue numeric)
language sql stable set search_path = public as $$
  with conv as (
    select v.id, ch.kind, v.handoff_at,
      exists (select 1 from messages m where m.conversation_id = v.id and m.author = 'equipe' and m.created_at >= date_from and m.created_at < date_to) as staff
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
    (select count(*) from conv where conv.kind = k.kind and handoff_at is null and not staff),
    (select case when count(*) > 0 then round(count(*) filter (where handoff_at is null and not staff)::numeric / count(*), 4) end from conv where conv.kind = k.kind),
    (select count(*) from conv where conv.kind = k.kind and handoff_at >= date_from and handoff_at < date_to),
    (select count(*) from first_channel f where f.kind = k.kind and f.created_at >= date_from and f.created_at < date_to),
    (select count(*) from sales s join first_channel f on f.id = s.contact_id where s.client_id = target and f.kind = k.kind and s.sold_at >= date_from and s.sold_at < date_to),
    (select coalesce(sum(s.amount), 0) from sales s join first_channel f on f.id = s.contact_id where s.client_id = target and f.kind = k.kind and s.sold_at >= date_from and s.sold_at < date_to)
  from kinds k order by 2 desc;
$$;

-- Por profissional: horários, comparecimentos, faltas, cancelamentos, faturamento e satisfação.
create or replace function public.report_professionals(target uuid, date_from timestamptz, date_to timestamptz)
returns table (name text, total bigint, attended bigint, no_show bigint, canceled bigint, no_show_rate numeric, revenue numeric, nps_avg numeric, nps_responses bigint)
language sql stable set search_path = public as $$
  select p.name,
    count(a.id),
    count(a.id) filter (where a.status = 'compareceu'),
    count(a.id) filter (where a.status = 'faltou'),
    count(a.id) filter (where a.status = 'cancelado'),
    case when count(a.id) filter (where a.status in ('compareceu', 'faltou')) > 0
      then round(count(a.id) filter (where a.status = 'faltou')::numeric / count(a.id) filter (where a.status in ('compareceu', 'faltou')), 4) end,
    (select coalesce(sum(s.amount), 0) from sales s join appointments x on x.id = s.appointment_id where x.professional_id = p.id and s.sold_at >= date_from and s.sold_at < date_to),
    (select round(avg(n.score), 1) from nps_responses n where n.professional_id = p.id and n.created_at >= date_from and n.created_at < date_to),
    (select count(*) from nps_responses n where n.professional_id = p.id and n.created_at >= date_from and n.created_at < date_to)
  from professionals p
  left join appointments a on a.professional_id = p.id and a.starts_at >= date_from and a.starts_at < date_to
  where p.client_id = target
  group by p.id, p.name
  order by 7 desc, 2 desc;
$$;

-- Por serviço: atendimentos, faltas, faturamento e preço médio.
create or replace function public.report_offerings(target uuid, date_from timestamptz, date_to timestamptz)
returns table (name text, total bigint, attended bigint, no_show bigint, revenue numeric, avg_price numeric)
language sql stable set search_path = public as $$
  select o.name,
    (select count(*) from appointments a where a.offering_id = o.id and a.starts_at >= date_from and a.starts_at < date_to),
    (select count(*) from appointments a where a.offering_id = o.id and a.status = 'compareceu' and a.starts_at >= date_from and a.starts_at < date_to),
    (select count(*) from appointments a where a.offering_id = o.id and a.status = 'faltou' and a.starts_at >= date_from and a.starts_at < date_to),
    (select coalesce(sum(s.amount), 0) from sales s where s.offering_id = o.id and s.sold_at >= date_from and s.sold_at < date_to),
    (select round(avg(s.amount), 2) from sales s where s.offering_id = o.id and s.sold_at >= date_from and s.sold_at < date_to)
  from offerings o where o.client_id = target
  order by 5 desc, 3 desc;
$$;

-- Clientes: base, novos, ativos (atendidos ou compraram), quem voltou e quem sumiu (comprou antes, nada há 90 dias).
create or replace function public.report_customers(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with active as (
    select distinct contact_id from sales where client_id = target and sold_at >= date_from and sold_at < date_to and contact_id is not null
    union
    select distinct contact_id from appointments where client_id = target and status = 'compareceu' and starts_at >= date_from and starts_at < date_to
  )
  select jsonb_build_object(
    'base', (select count(*) from contacts where client_id = target and created_at < date_to),
    'new', (select count(*) from contacts where client_id = target and created_at >= date_from and created_at < date_to),
    'active', (select count(*) from active),
    'returned', (select count(*) from active a where exists (select 1 from sales s where s.contact_id = a.contact_id and s.sold_at < date_from)
      or exists (select 1 from appointments x where x.contact_id = a.contact_id and x.status = 'compareceu' and x.starts_at < date_from)),
    'gone', (select count(*) from contacts c where c.client_id = target
      and exists (select 1 from sales s where s.contact_id = c.id)
      and not exists (select 1 from sales s where s.contact_id = c.id and s.sold_at >= date_to - interval '90 days'))
  );
$$;

create or replace function public.report_top_customers(target uuid, date_from timestamptz, date_to timestamptz, lim int default 10)
returns table (contact_id uuid, name text, visits bigint, purchases bigint, revenue numeric)
language sql stable set search_path = public as $$
  select c.id, coalesce(c.name, 'Sem nome'),
    (select count(*) from appointments a where a.contact_id = c.id and a.status = 'compareceu' and a.starts_at >= date_from and a.starts_at < date_to),
    count(s.id), coalesce(sum(s.amount), 0)
  from contacts c join sales s on s.contact_id = c.id and s.sold_at >= date_from and s.sold_at < date_to
  where c.client_id = target
  group by c.id, c.name
  order by 5 desc
  limit greatest(1, least(lim, 500));
$$;
