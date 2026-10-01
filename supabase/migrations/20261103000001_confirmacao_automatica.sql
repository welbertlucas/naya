-- Confirmação automática de agendamento (Etapa 1: texto, sem botões). kind='confirmacao' já existia no enum de
-- automations desde a migração base — não precisa de valor novo, mesma situação do lembrete.
--
-- Toda empresa ganha a automação "Confirmação 24h antes" sozinha, desligada por padrão — mesma lógica do
-- lembrete (sem tela pra configurar ainda, ninguém manda mensagem automática de verdade sem decisão explícita).
create or replace function public.clients_confirmacao_automation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, steps) values (
    new.id, 'confirmacao', 'Confirmação 24h antes', false,
    jsonb_build_array(jsonb_build_object('text', 'Oi, {primeiro_nome}! Passando para confirmar seu horário de {servico} hoje às {hora} com {profissional}. Você confirma sua presença?'))
  ) on conflict do nothing;
  return new;
end $$;
create trigger clients_confirmacao after insert on public.clients for each row execute function public.clients_confirmacao_automation();
insert into public.automations (client_id, kind, name, active, steps)
  select c.id, 'confirmacao', 'Confirmação 24h antes', false,
    jsonb_build_array(jsonb_build_object('text', 'Oi, {primeiro_nome}! Passando para confirmar seu horário de {servico} hoje às {hora} com {profissional}. Você confirma sua presença?'))
  from public.clients c
  where not exists (select 1 from public.automations a where a.client_id = c.id and a.kind = 'confirmacao');

-- Cria/atualiza/cancela a tarefa de confirmação — mesmo padrão exato do trigger do lembrete (appointments_lembrete),
-- com uma diferença: due_at = starts_at - 24h, e só cria a tarefa se esse horário teórico ainda está no futuro
-- (agendamento feito com menos de 24h de antecedência não ganha pergunta de confirmação — só o lembrete de 2h
-- continua valendo). Mesma trava "due_at is distinct" contra reabrir/reenviar uma confirmação já concluída por
-- causa de um status-flip sem remarcação de verdade (ex.: marcado -> confirmado por outro caminho).
create or replace function public.appointments_confirmacao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
  due timestamptz;
begin
  if tg_op = 'UPDATE' and new.status = old.status and new.starts_at = old.starts_at and new.ends_at = old.ends_at then
    return new;
  end if;
  select id into auto_id from automations where client_id = new.client_id and kind = 'confirmacao' limit 1;
  if auto_id is null then
    return new;
  end if;
  due := new.starts_at - interval '24 hours';
  if new.status in ('marcado', 'confirmado') and due > now() then
    insert into automation_runs (client_id, automation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
    values (new.client_id, auto_id, new.contact_id, new.id, 0, due, 'agendado', null)
    on conflict (automation_id, contact_id, appointment_id, step)
    do update set due_at = excluded.due_at, status = 'agendado', claimed_at = null
    where automation_runs.due_at is distinct from excluded.due_at;
  else
    update automation_runs set status = 'cancelado'
    where automation_id = auto_id and contact_id = new.contact_id and appointment_id = new.id and step = 0 and status = 'agendado';
  end if;
  return new;
end $$;
create trigger appointments_confirmacao after insert or update of status, starts_at, ends_at on public.appointments
  for each row execute function public.appointments_confirmacao();
revoke execute on function public.appointments_confirmacao() from public, anon, authenticated;
revoke execute on function public.clients_confirmacao_automation() from public, anon, authenticated;
