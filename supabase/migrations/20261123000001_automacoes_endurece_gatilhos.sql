-- Endurece os gatilhos das automações de sistema: cada um procura a automação da empresa por kind, e até agora
-- fazia isso sem filtrar "managed" e sem ordem ("limit 1"). Como a RLS deixava uma sessão com a permissão
-- 'automacoes' inserir uma segunda linha do mesmo kind (não-managed), o gatilho podia ligar a tarefa à linha
-- errada (texto e "ativa" diferentes da automação de sistema). Agora: só a linha managed (a de sistema, única por
-- empresa e kind pelo índice automations_managed_kind_idx), com ordem definida.
--
-- Mesmo corpo de cada função, mudando só a busca. "create or replace": nunca se edita uma migration já aplicada.

create or replace function public.appointments_falta_deteccao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  sys_id uuid;
begin
  if tg_op = 'UPDATE' and new.status = old.status and new.starts_at = old.starts_at and new.ends_at = old.ends_at then
    return new;
  end if;
  select id into sys_id from automations where client_id = new.client_id and kind = 'falta_deteccao' and managed order by created_at limit 1;
  if sys_id is null then
    return new;
  end if;
  if new.status in ('marcado', 'confirmado') then
    insert into automation_runs (client_id, automation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
    values (new.client_id, sys_id, new.contact_id, new.id, 0, new.ends_at + interval '30 minutes', 'agendado', null)
    on conflict (automation_id, contact_id, appointment_id, step) where conversation_id is null
    do update set due_at = excluded.due_at, status = 'agendado', claimed_at = null;
  else
    update automation_runs set status = 'cancelado'
    where automation_id = sys_id and contact_id = new.contact_id and appointment_id = new.id and step = 0 and status = 'agendado';
  end if;
  return new;
end $$;

create or replace function public.appointments_lembrete()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
begin
  if tg_op = 'UPDATE' and new.status = old.status and new.starts_at = old.starts_at and new.ends_at = old.ends_at then
    return new;
  end if;
  select id into auto_id from automations where client_id = new.client_id and kind = 'lembrete' and managed order by created_at limit 1;
  if auto_id is null then
    return new;
  end if;
  if new.status in ('marcado', 'confirmado') and new.starts_at > now() then
    insert into automation_runs (client_id, automation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
    values (new.client_id, auto_id, new.contact_id, new.id, 0, new.starts_at - interval '2 hours', 'agendado', null)
    on conflict (automation_id, contact_id, appointment_id, step) where conversation_id is null
    do update set due_at = excluded.due_at, status = 'agendado', claimed_at = null
    where automation_runs.due_at is distinct from excluded.due_at;
  else
    update automation_runs set status = 'cancelado'
    where automation_id = auto_id and contact_id = new.contact_id and appointment_id = new.id and step = 0 and status = 'agendado';
  end if;
  return new;
end $$;

create or replace function public.appointments_confirmacao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
  due timestamptz;
begin
  if tg_op = 'UPDATE' and new.status = old.status and new.starts_at = old.starts_at and new.ends_at = old.ends_at then
    return new;
  end if;
  select id into auto_id from automations where client_id = new.client_id and kind = 'confirmacao' and managed order by created_at limit 1;
  if auto_id is null then
    return new;
  end if;
  due := new.starts_at - interval '24 hours';
  if new.status in ('marcado', 'confirmado') and due > now() then
    insert into automation_runs (client_id, automation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
    values (new.client_id, auto_id, new.contact_id, new.id, 0, due, 'agendado', null)
    on conflict (automation_id, contact_id, appointment_id, step) where conversation_id is null
    do update set due_at = excluded.due_at, status = 'agendado', claimed_at = null
    where automation_runs.due_at is distinct from excluded.due_at;
  else
    update automation_runs set status = 'cancelado'
    where automation_id = auto_id and contact_id = new.contact_id and appointment_id = new.id and step = 0 and status = 'agendado';
  end if;
  return new;
end $$;

create or replace function public.messages_encerramento()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
  conv_status text;
  conv_contact uuid;
begin
  select id into auto_id from automations where client_id = new.client_id and kind = 'encerramento' and managed order by created_at limit 1;
  if auto_id is null then
    return new;
  end if;
  select status, contact_id into conv_status, conv_contact from conversations where id = new.conversation_id;
  if conv_status is distinct from 'ia' then
    return new; -- com a equipe (ou já encerrada): não mexe no relógio de inatividade
  end if;
  insert into automation_runs (client_id, automation_id, conversation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
  values (new.client_id, auto_id, new.conversation_id, conv_contact, null, 0, new.created_at + interval '20 minutes', 'agendado', null)
  on conflict (automation_id, conversation_id, step) where conversation_id is not null
  do update set due_at = excluded.due_at, status = 'agendado', claimed_at = null
  where automation_runs.due_at is distinct from excluded.due_at;
  update automation_runs set status = 'cancelado'
  where automation_id = auto_id and conversation_id = new.conversation_id and step = 1 and status = 'agendado';
  return new;
end $$;

create or replace function public.conversations_encerramento()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
  last_in timestamptz;
begin
  if new.status = old.status then
    return new; -- "update of status" dispara pela coluna estar no SET, não só quando o valor muda de verdade
  end if;
  select id into auto_id from automations where client_id = new.client_id and kind = 'encerramento' and managed order by created_at limit 1;
  if auto_id is null then
    return new;
  end if;
  if new.status != 'ia' then
    update automation_runs set status = 'cancelado'
    where automation_id = auto_id and conversation_id = new.id and step in (0, 1) and status = 'agendado';
  elsif old.status = 'humano' then
    update automation_runs set status = 'cancelado'
    where automation_id = auto_id and conversation_id = new.id and step in (0, 1) and status = 'agendado';
    select max(created_at) into last_in from messages where conversation_id = new.id and direction = 'in';
    if last_in is not null then
      insert into automation_runs (client_id, automation_id, conversation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
      values (new.client_id, auto_id, new.id, new.contact_id, null, 0, last_in + interval '20 minutes', 'agendado', null)
      on conflict (automation_id, conversation_id, step) where conversation_id is not null
      do update set due_at = excluded.due_at, status = 'agendado', claimed_at = null;
    end if;
  end if;
  return new;
end $$;

create or replace function public.conversations_nps()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
  blocked boolean;
begin
  if new.status = old.status then
    return new; -- "update of status" dispara pela coluna estar no SET, não só quando o valor muda de verdade
  end if;
  if new.status != 'encerrada' then
    return new;
  end if;
  select id into auto_id from automations where client_id = new.client_id and kind = 'nps' and managed order by created_at limit 1;
  if auto_id is null then
    return new;
  end if;
  select exists(
    select 1 from appointments where client_id = new.client_id and contact_id = new.contact_id and status in ('marcado', 'confirmado')
  ) into blocked;
  if blocked then
    return new;
  end if;
  insert into automation_runs (client_id, automation_id, conversation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
  values (new.client_id, auto_id, new.id, new.contact_id, null, 0, now() + interval '15 minutes', 'agendado', null)
  on conflict (automation_id, conversation_id, step) where conversation_id is not null do nothing;
  return new;
end $$;

create or replace function public.appointments_nps()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
  still_pending boolean;
  conv_id uuid;
begin
  if tg_op = 'UPDATE' and new.status = old.status then
    return new;
  end if;
  if new.status not in ('compareceu', 'faltou', 'cancelado') then
    return new;
  end if;
  select id into auto_id from automations where client_id = new.client_id and kind = 'nps' and managed order by created_at limit 1;
  if auto_id is null then
    return new;
  end if;
  select exists(
    select 1 from appointments where client_id = new.client_id and contact_id = new.contact_id and status in ('marcado', 'confirmado')
  ) into still_pending;
  if still_pending then
    return new;
  end if;
  select id into conv_id from conversations
    where client_id = new.client_id and contact_id = new.contact_id and status = 'encerrada'
    order by last_message_at desc limit 1;
  if conv_id is null then
    return new;
  end if;
  insert into automation_runs (client_id, automation_id, conversation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
  values (new.client_id, auto_id, conv_id, new.contact_id, null, 0, now() + interval '15 minutes', 'agendado', null)
  on conflict (automation_id, conversation_id, step) where conversation_id is not null do nothing;
  return new;
end $$;

-- Na origem: a sessão não cria mais linhas de tipo de sistema (só o sistema cria, já como managed). Os tipos
-- reservados ainda sem tela (falta, reativacao, aniversario, lead_sem_agendamento) continuam como estavam.
create policy "tipos de sistema nascem do sistema" on public.automations as restrictive for insert
  with check (kind not in ('falta_deteccao', 'lembrete', 'confirmacao', 'encerramento', 'nps'));
