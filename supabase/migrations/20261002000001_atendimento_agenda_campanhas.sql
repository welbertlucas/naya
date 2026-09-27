-- Painel de atendimento (IA x equipe, por atendente e por setor), mapa de calor das mensagens, alertas,
-- agendamento online com reserva temporária do horário, criador de campanhas e endereço dos contatos.

-- ============ Setores (departamentos) ============
create table public.departments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique (client_id, name)
);
alter table public.members add column if not exists department_id uuid references public.departments (id) on delete set null;
alter table public.conversations
  add column if not exists department_id uuid references public.departments (id) on delete set null,
  add column if not exists closed_at timestamptz;

-- Encerrar registra quando; reabrir limpa.
create or replace function public.conversations_closed_at()
returns trigger language plpgsql as $$
begin
  if new.status = 'encerrada' and old.status is distinct from 'encerrada' then new.closed_at := coalesce(new.closed_at, now());
  elsif new.status <> 'encerrada' then new.closed_at := null;
  end if;
  return new;
end $$;
create trigger conversations_closed_at before update of status on public.conversations
  for each row execute function public.conversations_closed_at();
revoke execute on function public.conversations_closed_at() from public, anon, authenticated;

-- Quem assume a conversa leva o setor dele.
create or replace function public.conversations_department()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.assignee is not null and new.assignee is distinct from old.assignee then
    new.department_id := coalesce((select department_id from members where user_id = new.assignee and client_id = new.client_id), new.department_id);
  end if;
  return new;
end $$;
create trigger conversations_department before update of assignee on public.conversations
  for each row execute function public.conversations_department();
revoke execute on function public.conversations_department() from public, anon, authenticated;

-- ============ Endereço dos contatos ============
alter table public.contacts
  add column if not exists cep text check (cep is null or cep ~ '^[0-9]{8}$'),
  add column if not exists street text,
  add column if not exists street_number text,
  add column if not exists complement text,
  add column if not exists neighborhood text,
  add column if not exists city text;

-- ============ Agendamento online ============
alter table public.client_settings add column if not exists booking_enabled boolean not null default false;

-- Reserva temporária: quem está escolhendo um horário na página segura ele por alguns minutos.
create table public.booking_holds (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  professional_id uuid not null references public.professionals (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  token text not null,
  expires_at timestamptz not null default now() + interval '5 minutes',
  created_at timestamptz not null default now()
);
create index booking_holds_idx on public.booking_holds (professional_id, starts_at);

-- ============ Criador de campanhas ============
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  objective text,
  channel text not null default 'whatsapp',
  message text,
  art_id uuid references public.content_arts (id) on delete set null,
  audience jsonb not null default '{}',   -- { list?: chave do Radar, filter_id?: filtro, tags?: [...] }
  status text not null default 'rascunho' check (status in ('rascunho', 'agendada', 'na_fila', 'cancelada')),
  scheduled_for timestamptz,
  recipients int,
  queued_at timestamptz,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.crm_tasks add column if not exists campaign_id uuid references public.campaigns (id) on delete set null;
-- Campanha agendada: as mensagens ficam na fila e só saem a partir deste horário.
alter table public.crm_tasks add column if not exists send_after timestamptz;

alter table public.departments enable row level security;
alter table public.booking_holds enable row level security;
alter table public.campaigns enable row level security;
create policy "ver" on public.departments for select using (public.can_access(client_id));
create policy "alterar" on public.departments for all using (public.has_perm(client_id, 'equipe')) with check (public.has_perm(client_id, 'equipe'));
create policy "ver" on public.booking_holds for select using (public.has_perm(client_id, 'agenda'));
create policy "ver" on public.campaigns for select using (public.has_perm(client_id, 'campanhas'));
create policy "alterar" on public.campaigns for all using (public.has_perm(client_id, 'campanhas')) with check (public.has_perm(client_id, 'campanhas'));
-- Quem cuida das campanhas coloca (e cancela) as mensagens da campanha na fila, mesmo sem acesso ao Radar.
create policy "campanha: ver" on public.crm_tasks for select using (campaign_id is not null and public.has_perm(client_id, 'campanhas'));
create policy "campanha: incluir" on public.crm_tasks for insert with check (campaign_id is not null and kind = 'mensagem_ia' and public.has_perm(client_id, 'campanhas'));
create policy "campanha: cancelar" on public.crm_tasks for update using (campaign_id is not null and public.has_perm(client_id, 'campanhas')) with check (campaign_id is not null and public.has_perm(client_id, 'campanhas'));
select public.add_tenant_keys();

-- ============ Painel de atendimento ============
-- Conversas com mensagem do cliente no período. Primeira resposta = primeira mensagem nossa depois da primeira do cliente.
-- Espera pela equipe = da transferência até a primeira resposta da equipe. Atendimento do setor = da transferência ao encerramento.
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
    'by_attendant', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'conversations', n, 'avg_wait_s', w, 'avg_handling_s', h, 'nps', nps, 'nps_responses', nr) order by n desc)
      from (select coalesce(m.name, 'Equipe') as name, count(*) as n, round(avg(s.wait_s)) as w, round(avg(s.handle_s)) as h,
              (select nc.nps from nps_calc nc where nc.kind = 'atendente' and nc.label = coalesce(m.name, 'Equipe')) as nps,
              (select nc.n from nps_calc nc where nc.kind = 'atendente' and nc.label = coalesce(m.name, 'Equipe')) as nr
            from secs s join members m on m.user_id = s.assignee and m.client_id = target group by m.name) x), '[]'),
    'by_department', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'conversations', n, 'avg_wait_s', w, 'avg_handling_s', h, 'nps', nps, 'nps_responses', nr) order by n desc)
      from (select d.name, count(*) as n, round(avg(s.wait_s)) as w, round(avg(s.handle_s)) as h,
              (select round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / nullif(count(*), 0)) from nps where nps.department_id = d.id) as nps,
              (select count(*) from nps where nps.department_id = d.id) as nr
            from secs s join departments d on d.id = s.department_id group by d.id, d.name) x), '[]'),
    'nps_ai', (select nps from nps_calc where kind = 'ia'),
    'nps_ai_responses', (select n from nps_calc where kind = 'ia')
  );
$$;

-- Mapa de calor: mensagens de clientes por dia da semana e hora (fuso de São Paulo), e quem respondeu.
create or replace function public.message_heatmap(target uuid, date_from timestamptz, date_to timestamptz)
returns table (dow int, hour int, inbound bigint, answered_ai bigint, answered_team bigint)
language sql stable set search_path = public as $$
  with ins as (
    select m.id, m.conversation_id, m.created_at,
      extract(dow from m.created_at at time zone 'America/Sao_Paulo')::int as dow,
      extract(hour from m.created_at at time zone 'America/Sao_Paulo')::int as hour,
      (select n.author from messages n where n.conversation_id = m.conversation_id and n.direction = 'out' and n.author in ('ia', 'equipe') and n.created_at >= m.created_at order by n.created_at limit 1) as replied_by
    from messages m where m.client_id = target and m.direction = 'in' and m.created_at >= date_from and m.created_at < date_to
  )
  select dow, hour, count(*), count(*) filter (where replied_by = 'ia'), count(*) filter (where replied_by = 'equipe')
  from ins group by dow, hour order by dow, hour;
$$;

-- Fora do horário de atendimento (dias e horas da agenda): quantas chegaram e quantas a IA respondeu.
create or replace function public.after_hours(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with s as (select booking_days, booking_open, booking_close from client_settings where client_id = target),
  ins as (
    select m.created_at at time zone 'America/Sao_Paulo' as local,
      (select n.author from messages n where n.conversation_id = m.conversation_id and n.direction = 'out' and n.author in ('ia', 'equipe') and n.created_at >= m.created_at order by n.created_at limit 1) as replied_by,
      (select extract(epoch from min(n.created_at) - m.created_at) from messages n where n.conversation_id = m.conversation_id and n.direction = 'out' and n.author = 'ia' and n.created_at >= m.created_at) as ai_s
    from messages m where m.client_id = target and m.direction = 'in' and m.created_at >= date_from and m.created_at < date_to
  ),
  off as (
    select ins.* from ins, s
    where not (extract(dow from local)::int = any (s.booking_days)) or local::time < s.booking_open or local::time >= s.booking_close
  )
  select jsonb_build_object(
    'inbound', (select count(*) from off),
    'answered_ai', (select count(*) from off where replied_by = 'ia'),
    'answered_ai_rate', (select case when count(*) > 0 then round(count(*) filter (where replied_by = 'ia')::numeric / count(*), 4) end from off),
    'avg_ai_s', (select round(avg(ai_s)) from off where replied_by = 'ia'),
    'latest', (select jsonb_agg(x) from (select to_char(local, 'DD/MM HH24:MI') as at, replied_by from off order by local desc limit 5) x)
  );
$$;

-- ============ Alertas do sino (fonte única) ============
create or replace function public.alerts(target uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'waiting', (select count(*) from public.waiting_reply(target)),
    'detractors', (select count(*) from nps_responses where client_id = target and score <= 6 and replied_at is null and created_at > now() - interval '30 days'),
    'brain_pending', (select count(*) from brain_pending where client_id = target and status = 'aberta'),
    'unconfirmed_tomorrow', (select count(*) from public.talk_today(target) where reason = 'confirmar'),
    'team_tasks', (select count(*) from crm_tasks where client_id = target and kind = 'contato_equipe' and status = 'fila'),
    'rewards', (select count(*) from referral_rewards where client_id = target and status = 'liberado'),
    'ai_budget_pct', (select case when (b ->> 'budget_cents')::int > 0 then round((b ->> 'cost_micros')::numeric / 10000 / (b ->> 'budget_cents')::numeric, 2) end from (select public.ai_spend_today(target) as b) x)
  );
$$;

-- "Quem está livre?" também desconta quem está com o horário reservado agora na página online.
create or replace function public.free_professionals(target uuid, period_start timestamptz, period_end timestamptz)
returns table (professional_id uuid, name text, role text)
language sql stable set search_path = public as $$
  select p.id, p.name, p.role from professionals p
  where p.client_id = target and p.active
    and not exists (select 1 from appointments a where a.professional_id = p.id and a.status <> 'cancelado'
      and tstzrange(a.starts_at, a.ends_at) && tstzrange(period_start, period_end))
    and not exists (select 1 from booking_holds h where h.professional_id = p.id and h.expires_at > now()
      and tstzrange(h.starts_at, h.ends_at) && tstzrange(period_start, period_end))
  order by p.name;
$$;

-- ============ Perfil do contato ============
-- Satisfação, origem (canal, anúncio, quem indicou) e as indicações que o contato fez.
-- Roda com as permissões de quem pede (as regras de acesso valem aqui também).
create or replace function public.contact_profile(contact uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'nps_last', (select score from nps_responses where contact_id = contact order by created_at desc limit 1),
    'nps_last_at', (select created_at from nps_responses where contact_id = contact order by created_at desc limit 1),
    'nps_avg', (select round(avg(score)::numeric, 1) from nps_responses where contact_id = contact),
    'nps_count', (select count(*) from nps_responses where contact_id = contact),
    'first_channel', (select ci.channel_kind from contact_identities ci where ci.contact_id = contact order by ci.created_at limit 1),
    'referred_by', (
      select jsonb_build_object('contact_id', rc.id, 'name', rc.name, 'code', rr.code, 'status', r.status, 'at', r.created_at)
      from referrals r join referrers rr on rr.id = r.referrer_id join contacts rc on rc.id = rr.contact_id
      where r.referred_contact_id = contact limit 1),
    'referrals', coalesce((
      select jsonb_agg(jsonb_build_object('contact_id', fc.id, 'name', fc.name, 'status', r.status, 'at', r.created_at, 'attended', r.status = 'compareceu') order by r.created_at desc)
      from referrals r join referrers rr on rr.id = r.referrer_id join contacts fc on fc.id = r.referred_contact_id
      where rr.contact_id = contact and r.status <> 'invalida'), '[]'::jsonb),
    'referral_code', (select code from referrers where contact_id = contact and active order by created_at limit 1)
  );
$$;
