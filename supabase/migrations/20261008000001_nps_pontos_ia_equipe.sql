-- Satisfação como no Motriz: pontos de contato (os profissionais juntos numa linha, com a nota de cada um ao abrir),
-- pesquisa pública por link e comparativo IA × equipe com os principais números de cada atendente.

create table public.nps_touchpoints (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  kind text not null default 'ambiente' check (kind in ('canal', 'pessoa', 'ambiente', 'servico')),
  asks_professional boolean not null default false, -- "Profissional que te atendeu": vira o nome de quem atendeu
  sort int not null default 0,
  active boolean not null default true,
  unique (client_id, name)
);
create table public.nps_answers (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  response_id uuid not null references public.nps_responses (id) on delete cascade,
  touchpoint_id uuid not null references public.nps_touchpoints (id) on delete cascade,
  label text not null, -- nome mostrado na hora (ex.: "Ana")
  score int not null check (score between 0 and 10),
  unique (response_id, touchpoint_id)
);
-- Convite da pesquisa: link único para o cliente responder (nota geral, pontos de contato e comentário).
create table public.nps_invites (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  contact_id uuid references public.contacts (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete set null,
  appointment_id uuid references public.appointments (id) on delete set null,
  professional_id uuid references public.professionals (id) on delete set null,
  channel text,
  created_by_name text,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  response_id uuid references public.nps_responses (id) on delete set null
);

create or replace function public.nps_touchpoints_defaults()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into nps_touchpoints (client_id, name, kind, asks_professional, sort) values
    (new.id, 'Atendimento pelo WhatsApp', 'canal', false, 1), (new.id, 'Recepção', 'pessoa', false, 2),
    (new.id, 'Profissional que te atendeu', 'pessoa', true, 3), (new.id, 'Limpeza', 'ambiente', false, 4),
    (new.id, 'Estrutura e conforto', 'ambiente', false, 5), (new.id, 'Tempo de espera', 'servico', false, 6)
  on conflict do nothing;
  return new;
end $$;
create trigger clients_nps_touchpoints after insert on public.clients for each row execute function public.nps_touchpoints_defaults();
insert into public.nps_touchpoints (client_id, name, kind, asks_professional, sort)
select c.id, x.name, x.kind, x.pro, x.sort from public.clients c cross join (values
  ('Atendimento pelo WhatsApp', 'canal', false, 1), ('Recepção', 'pessoa', false, 2), ('Profissional que te atendeu', 'pessoa', true, 3),
  ('Limpeza', 'ambiente', false, 4), ('Estrutura e conforto', 'ambiente', false, 5), ('Tempo de espera', 'servico', false, 6)) as x(name, kind, pro, sort)
on conflict do nothing;

alter table public.nps_touchpoints enable row level security;
alter table public.nps_answers enable row level security;
alter table public.nps_invites enable row level security;
create policy "ver" on public.nps_touchpoints for select using (public.can_access(client_id));
create policy "alterar" on public.nps_touchpoints for all using (public.has_perm(client_id, 'configuracoes')) with check (public.has_perm(client_id, 'configuracoes'));
create policy "ver" on public.nps_answers for select using (public.has_perm(client_id, 'nps'));
-- Respostas chegam pela página pública da pesquisa, gravadas pelo servidor.
create policy "ver" on public.nps_invites for select using (public.has_perm(client_id, 'nps') or public.has_perm(client_id, 'conversas'));
create policy "criar" on public.nps_invites for insert with check (public.has_perm(client_id, 'nps') or public.has_perm(client_id, 'conversas'));
select public.add_tenant_keys();

create or replace function public.nps_report(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with r as (
    select n.*, p.name as professional
    from nps_responses n left join professionals p on p.id = n.professional_id
    where n.client_id = target and n.created_at >= date_from and n.created_at < date_to
  ),
  sent as (
    select count(*) as n from automation_runs ar join automations au on au.id = ar.automation_id
    where ar.client_id = target and au.kind = 'nps' and ar.status = 'enviado' and ar.sent_at >= date_from and ar.sent_at < date_to
  ),
  groups as (
    select professional as label, count(*) as n, round(avg(score), 1) as avg,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from r where professional is not null group by professional
  ),
  channels as (
    select coalesce(channel, 'outro') as label, count(*) as n, round(avg(score), 1) as avg,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from r group by 1
  ),
  months as (
    select to_char(created_at at time zone 'America/Sao_Paulo', 'YYYY-MM') as m, count(*) as n,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from r group by 1
  ),
  answers as (
    select a.label, a.score, t.asks_professional, t.sort
    from nps_answers a join nps_touchpoints t on t.id = a.touchpoint_id join r on r.id = a.response_id
  ),
  points as (
    select label, min(sort) as sort, count(*) as n, round(avg(score), 1) as avg,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from answers where not asks_professional group by label
  ),
  pros as (
    select label, count(*) as n, round(avg(score), 1) as avg,
      round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) as nps
    from answers where asks_professional group by label
  ),
  cfg as (select coalesce((select review_min_score from client_settings where client_id = target), 9) as min_score)
  select jsonb_build_object(
    'responses', (select count(*) from r),
    'nps', (select case when count(*) > 0 then round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)) end from r),
    'avg', (select round(avg(score), 1) from r),
    'promoters', (select count(*) from r where score >= 9),
    'passives', (select count(*) from r where score between 7 and 8),
    'detractors', (select count(*) from r where score <= 6),
    'promoters_rate', (select case when count(*) > 0 then round(count(*) filter (where score >= 9)::numeric / count(*), 4) end from r),
    'passives_rate', (select case when count(*) > 0 then round(count(*) filter (where score between 7 and 8)::numeric / count(*), 4) end from r),
    'detractors_rate', (select case when count(*) > 0 then round(count(*) filter (where score <= 6)::numeric / count(*), 4) end from r),
    'sent', (select n from sent),
    'response_rate', (select case when s.n > 0 then round((select count(*) from r)::numeric / s.n, 4) end from sent s),
    'unanswered_detractors', (select count(*) from r where score <= 6 and replied_at is null),
    'by_professional', coalesce((select jsonb_agg(jsonb_build_object('label', g.label, 'n', g.n, 'avg', g.avg, 'nps', g.nps) order by g.avg desc) from groups g), '[]'),
    'by_channel', coalesce((select jsonb_agg(jsonb_build_object('label', c.label, 'n', c.n, 'avg', c.avg, 'nps', c.nps) order by c.n desc) from channels c), '[]'),
    'by_touchpoint', coalesce((select jsonb_agg(jsonb_build_object('label', p.label, 'n', p.n, 'avg', p.avg, 'nps', p.nps) order by p.nps desc, p.sort) from points p), '[]'),
    'professionals', (select case when count(*) > 0 then jsonb_build_object('n', count(*), 'avg', round(avg(score), 1),
        'nps', round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*)),
        'items', (select jsonb_agg(jsonb_build_object('label', p.label, 'n', p.n, 'avg', p.avg, 'nps', p.nps) order by p.avg desc) from pros p)) end
      from answers where asks_professional),
    'trend', coalesce((select jsonb_agg(jsonb_build_object('m', mo.m, 'n', mo.n, 'nps', mo.nps) order by mo.m) from months mo), '[]'),
    'google', jsonb_build_object(
      'eligible', (select count(*) from r, cfg where score >= cfg.min_score),
      'asked', (select count(*) from r where review_requested_at is not null),
      'clicked', (select count(*) from r where review_clicked_at is not null)
    )
  );
$$;

create or replace function public.service_dashboard(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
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
    select source, count(*) as n from appointments where client_id = target and created_at >= date_from and created_at < date_to and status <> 'cancelado' group by source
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
              (select count(*) from appointments ap where ap.client_id = target and ap.created_by_name = m.name and ap.source = 'equipe'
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
$$;
