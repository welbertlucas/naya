-- NPS automático após encerramento de conversa. kind='nps' já existia no enum de automations (e já era contado
-- por nps_report) — nenhuma mudança de enum e nenhuma mudança estrutural em automation_runs: a tarefa usa
-- conversation_id como chave de deduplicação, caindo no mesmo índice parcial já criado pro encerramento
-- (automation_runs_conversation_step_idx). Dois gatilhos, cada um só cria a tarefa quando sua própria condição
-- está satisfeita; "on conflict ... do nothing" garante que o mesmo encerramento nunca gera duas linhas, mesmo
-- que os dois gatilhos cheguem a disparar pro mesmo (automation_id, conversation_id, step).
create or replace function public.clients_nps_automation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, steps) values (
    new.id, 'nps', 'Pesquisa de satisfação pós-atendimento', false,
    jsonb_build_array(jsonb_build_object('text', 'Olá, {primeiro_nome}! 😊
Sua conversa com a Naya foi encerrada. Gostaríamos muito de saber como foi sua experiência com nosso atendimento.

Sua avaliação leva menos de 1 minuto:
{link}

Obrigado por nos ajudar a melhorar!'))
  ) on conflict do nothing;
  return new;
end $$;
create trigger clients_nps after insert on public.clients for each row execute function public.clients_nps_automation();
insert into public.automations (client_id, kind, name, active, steps)
  select c.id, 'nps', 'Pesquisa de satisfação pós-atendimento', false,
    jsonb_build_array(jsonb_build_object('text', 'Olá, {primeiro_nome}! 😊
Sua conversa com a Naya foi encerrada. Gostaríamos muito de saber como foi sua experiência com nosso atendimento.

Sua avaliação leva menos de 1 minuto:
{link}

Obrigado por nos ajudar a melhorar!'))
  from public.clients c
  where not exists (select 1 from public.automations a where a.client_id = c.id and a.kind = 'nps');

-- Conversa encerrada: cria a tarefa de NPS (due_at = agora + 15min) SE não existir nenhum agendamento
-- marcado/confirmado do contato (cancelado/compareceu/faltou/inexistente não bloqueiam). Se existir, não cria
-- nada agora — quem cria depois é o gatilho de appointments, quando esse agendamento for resolvido.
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
  select id into auto_id from automations where client_id = new.client_id and kind = 'nps' limit 1;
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
create trigger conversations_nps after update of status on public.conversations
  for each row execute function public.conversations_nps();

-- Agendamento sai de marcado/confirmado pra um estado final (compareceu, faltou OU cancelado): se não sobrar
-- nenhum outro agendamento marcado/confirmado do contato E já existir uma conversa encerrada esperando, cria a
-- tarefa de NPS agora (due_at = agora + 15min). Se a conversa ainda não foi encerrada, não faz nada — quem cria
-- depois é o gatilho de conversations, no fechamento.
--
-- "Cancelado" entra na lista de gatilhos (não só compareceu/faltou) porque ele nunca bloqueia o NPS sozinho (não
-- está no "still_pending" abaixo) — mas se foi ELE quem estava bloqueando a tarefa (conversa fechou com esse
-- agendamento ainda marcado, e ele acabou sendo cancelado em vez de resolvido), alguma coisa precisa reavaliar e
-- liberar o NPS, senão a tarefa fica presa pra sempre (nenhum evento futuro reconsideraria o caso).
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
  select id into auto_id from automations where client_id = new.client_id and kind = 'nps' limit 1;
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
create trigger appointments_nps after insert or update of status on public.appointments
  for each row execute function public.appointments_nps();

revoke execute on function public.clients_nps_automation() from public, anon, authenticated;
revoke execute on function public.conversations_nps() from public, anon, authenticated;
revoke execute on function public.appointments_nps() from public, anon, authenticated;
