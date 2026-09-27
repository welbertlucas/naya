-- Agenda como no Motriz (valor, quem marcou, motivo do cancelamento e histórico) e Satisfação (NPS) com Google.

alter table public.appointments
  add column if not exists price numeric(10, 2) check (price >= 0),
  add column if not exists created_by_name text,
  add column if not exists cancel_reason text;

alter table public.client_settings
  add column if not exists agenda_view text not null default 'semana' check (agenda_view in ('dia', 'semana', 'grade', 'mes', 'profissionais')),
  add column if not exists review_min_score int not null default 9 check (review_min_score between 7 and 10),
  add column if not exists weather_enabled boolean not null default true;

-- Histórico de cada agendamento: quem marcou, confirmou, remarcou, desmarcou.
create table public.appointment_history (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  action text not null check (action in ('criado', 'confirmado', 'remarcado', 'cancelado', 'compareceu', 'faltou', 'alterado')),
  actor_type text not null check (actor_type in ('ia', 'equipe', 'contato', 'sistema')),
  actor_name text,
  detail text,
  at timestamptz not null default now()
);
create index appointment_history_appt_idx on public.appointment_history (appointment_id, at);
alter table public.appointment_history enable row level security;
create policy "ver" on public.appointment_history for select using (public.can_access(client_id));
select public.add_tenant_keys();

create or replace function public.appointments_track()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  who text := public.my_name(new.client_id);
  kind text := case when auth.uid() is not null or new.source = 'equipe' then 'equipe' when new.source = 'ia' then 'ia' when new.source = 'online' then 'contato' else 'sistema' end;
  act text;
  info text;
begin
  if tg_op = 'INSERT' then
    act := 'criado';
    if new.created_by_name is null then
      update appointments set created_by_name = coalesce(who, case new.source when 'ia' then 'Naya (IA)' when 'online' then 'Agendamento online' else 'Equipe' end) where id = new.id;
    end if;
  elsif new.starts_at <> old.starts_at then
    act := 'remarcado';
    info := 'de ' || to_char(old.starts_at at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI') || ' para ' || to_char(new.starts_at at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI');
  elsif new.status <> old.status then
    act := new.status;
    if act = 'marcado' then act := 'alterado'; end if;
    info := case when new.status = 'cancelado' then new.cancel_reason end;
  else
    return new;
  end if;
  insert into appointment_history (client_id, appointment_id, action, actor_type, actor_name, detail)
  values (new.client_id, new.id, act, kind, coalesce(who, case when act = 'criado' then new.created_by_name end, case kind when 'ia' then 'Naya (IA)' when 'contato' then 'O próprio cliente' when 'equipe' then 'Equipe' else 'Sistema' end), info);
  return new;
end $$;
create trigger appointments_track after insert or update of status, starts_at on public.appointments
  for each row execute function public.appointments_track();
revoke execute on function public.appointments_track() from public, anon, authenticated;

-- Remarcar (mantém a duração), desmarcar com motivo ou mudar o status. Respeita as regras de acesso de quem chama.
create or replace function public.change_appointment(target uuid, new_status text default null, new_starts_at timestamptz default null, reason text default null)
returns void language plpgsql set search_path = public as $$
declare a appointments;
begin
  select * into a from appointments where id = target;
  if not found then raise exception 'NAO_ENCONTRADO'; end if;
  if new_starts_at is not null then
    update appointments set starts_at = new_starts_at, ends_at = new_starts_at + (a.ends_at - a.starts_at),
      status = case when a.status in ('cancelado', 'faltou') then 'marcado' else a.status end
    where id = target;
  elsif new_status in ('marcado', 'confirmado', 'compareceu', 'faltou', 'cancelado') then
    update appointments set status = new_status, cancel_reason = case when new_status = 'cancelado' then nullif(trim(reason), '') else cancel_reason end where id = target;
  end if;
  if not found then raise exception 'SEM_PERMISSAO'; end if;
exception when exclusion_violation then
  raise exception 'HORARIO_OCUPADO';
end $$;

-- Quem está livre num período (sem atendimento sobreposto).
create or replace function public.free_professionals(target uuid, period_start timestamptz, period_end timestamptz)
returns table (professional_id uuid, name text, role text)
language sql stable set search_path = public as $$
  select p.id, p.name, p.role from professionals p
  where p.client_id = target and p.active
    and not exists (select 1 from appointments a where a.professional_id = p.id and a.status <> 'cancelado'
      and tstzrange(a.starts_at, a.ends_at) && tstzrange(period_start, period_end))
  order by p.name;
$$;

-- Satisfação: canal, profissional, atendimento, pedido de avaliação no Google e resposta da equipe.
alter table public.nps_responses
  add column if not exists channel text,
  add column if not exists professional_id uuid references public.professionals (id) on delete set null,
  add column if not exists appointment_id uuid references public.appointments (id) on delete set null,
  add column if not exists review_requested_at timestamptz,
  add column if not exists review_clicked_at timestamptz,
  add column if not exists reply_text text,
  add column if not exists reply_channel text check (reply_channel in ('whatsapp', 'whatsapp_manual', 'email', 'painel')),
  add column if not exists replied_at timestamptz,
  add column if not exists replied_by_name text;
select public.add_tenant_keys();

-- Relatório de satisfação (fonte única para a tela, o resumo e os relatórios).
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
    'by_professional', coalesce((select jsonb_agg(to_jsonb(g) order by g.avg desc) from groups g), '[]'),
    'by_channel', coalesce((select jsonb_agg(to_jsonb(c) order by c.n desc) from channels c), '[]'),
    'trend', coalesce((select jsonb_agg(to_jsonb(m) order by m.m) from months m), '[]'),
    'google', jsonb_build_object(
      'eligible', (select count(*) from r, cfg where score >= cfg.min_score),
      'asked', (select count(*) from r where review_requested_at is not null),
      'clicked', (select count(*) from r where review_clicked_at is not null)
    )
  );
$$;

-- Quem cuida da satisfação (permissão "nps") registra a resposta a quem avaliou.
drop policy "alterar" on public.nps_responses;
create policy "alterar" on public.nps_responses for all using (public.has_perm(client_id, 'nps')) with check (public.has_perm(client_id, 'nps'));
