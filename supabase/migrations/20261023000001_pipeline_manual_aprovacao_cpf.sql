-- Quem aprovou ou recusou um agendamento fica no histórico com um rótulo próprio (antes caía em "alterado").
alter table public.appointment_history drop constraint appointment_history_action_check;
alter table public.appointment_history add constraint appointment_history_action_check
  check (action in ('criado', 'aprovado', 'confirmado', 'remarcado', 'cancelado', 'compareceu', 'faltou', 'alterado'));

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
    act := case when old.status = 'pendente' and new.status = 'marcado' then 'aprovado' when new.status = 'marcado' then 'alterado' else new.status end;
    info := case when new.status = 'cancelado' then new.cancel_reason end;
  else
    return new;
  end if;
  insert into appointment_history (client_id, appointment_id, action, actor_type, actor_name, detail)
  values (new.client_id, new.id, act, kind, coalesce(who, case when act = 'criado' then new.created_by_name end, case kind when 'ia' then 'Naya (IA)' when 'contato' then 'O próprio cliente' when 'equipe' then 'Equipe' else 'Sistema' end), info);
  return new;
end $$;
revoke execute on function public.appointments_track() from public, anon, authenticated;

-- Pipeline (Radar): a equipe pode mover um card na mão; sem isso, continua calculado sozinho (etapa 6 do plano de Naya).
alter table public.contacts add column if not exists pipeline_stage text
  check (pipeline_stage is null or pipeline_stage in ('novo', 'follow_up', 'qualificado', 'agendado', 'cliente', 'perdido'));
alter table public.contacts add column if not exists cpf text check (cpf is null or cpf ~ '^[0-9]{11}$');
create unique index if not exists contacts_cpf_idx on public.contacts (client_id, cpf) where cpf is not null;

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
    (select count(*) from appointments a where a.contact_id = c.id and a.status = 'compareceu') as visit_count,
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
  coalesce(pipeline_stage, case
    when 'perdido' = any (tags) then 'perdido'
    when next_appointment_at is not null then 'agendado'
    when visit_count > 0 then 'cliente'
    when 'interessado' = any (tags) then 'qualificado'
    when last_activity < now() - interval '60 days' then 'perdido'
    when created_at > now() - interval '3 days' then 'novo'
    else 'follow_up'
  end) as pipeline_stage,
  coalesce(temperature, case
    when next_appointment_at is not null or ('interessado' = any (tags) and last_activity > now() - interval '3 days') then 'quente'
    when last_activity > now() - interval '14 days' then 'morno'
    else 'frio'
  end) as temperature,
  nps_response_id, nps_score,
  case when nps_score is null then null when nps_score >= 9 then 'promotor' when nps_score >= 7 then 'passivo' else 'detrator' end as nps_category,
  nps_comment, nps_answered_at, nps_replied_at,
  visit_count as visits
from calc;
