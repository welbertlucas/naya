-- Lembrete automático de agendamento (Etapa 1: mensagem simples, sem botões). kind='lembrete' já existia no
-- enum de automations desde a migração base — não precisa de valor novo, diferente da detecção de falta.
--
-- Toda empresa ganha a automação "Lembrete 2h antes" sozinha, já com o texto padrão aprovado — mas DESLIGADA
-- (active=false): ninguém manda mensagem automática pra cliente de verdade sem alguém ligar isso de propósito,
-- e ainda não existe tela pra isso (mesma situação já aceita para o reengajamento de falta). O texto fica em
-- automations.steps (jsonb), não em código: no futuro, trocar a mensagem por empresa é editar essa coluna, sem
-- mexer no motor nem no trigger.
create or replace function public.clients_lembrete_automation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, steps) values (
    new.id, 'lembrete', 'Lembrete 2h antes', false,
    jsonb_build_array(jsonb_build_object('text', 'Olá, {primeiro_nome}! Passando para lembrar que você tem um horário agendado hoje às {hora}, para {servico}, com {profissional}. Te esperamos!'))
  ) on conflict do nothing;
  return new;
end $$;
create trigger clients_lembrete after insert on public.clients for each row execute function public.clients_lembrete_automation();
insert into public.automations (client_id, kind, name, active, steps)
  select c.id, 'lembrete', 'Lembrete 2h antes', false,
    jsonb_build_array(jsonb_build_object('text', 'Olá, {primeiro_nome}! Passando para lembrar que você tem um horário agendado hoje às {hora}, para {servico}, com {profissional}. Te esperamos!'))
  from public.clients c
  where not exists (select 1 from public.automations a where a.client_id = c.id and a.kind = 'lembrete');

-- Cria/atualiza/cancela a tarefa de lembrete a cada criação/mudança de appointments — mesmo padrão do trigger de
-- detecção de falta (appointments_falta_deteccao): nunca escreve de volta em appointments, nunca falha a
-- transação do agendamento por causa disto. devido 2h antes do início, só enquanto o horário ainda está no
-- futuro (não faz sentido "lembrar" de algo que já passou) e o agendamento está marcado/confirmado.
--
-- Diferença importante em relação à detecção de falta: aqui o "do update" só reseta a tarefa quando o due_at
-- calculado realmente muda (reagendamento de verdade). Sem essa condição, uma simples troca de status (ex.:
-- marcado -> confirmado, sem remarcar nada) reabriria e reenviaria um lembrete que já tinha sido mandado — a
-- detecção de falta não tem esse risco porque só chega a um estado concluído quando o agendamento já virou
-- "faltou" (um estado que nunca é reaberto sem uma remarcação de verdade); o lembrete pode terminar "enviado"
-- enquanto o agendamento continua marcado/confirmado, então precisa dessa trava extra.
create or replace function public.appointments_lembrete()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
begin
  if tg_op = 'UPDATE' and new.status = old.status and new.starts_at = old.starts_at and new.ends_at = old.ends_at then
    return new;
  end if;
  select id into auto_id from automations where client_id = new.client_id and kind = 'lembrete' limit 1;
  if auto_id is null then
    return new;
  end if;
  if new.status in ('marcado', 'confirmado') and new.starts_at > now() then
    insert into automation_runs (client_id, automation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
    values (new.client_id, auto_id, new.contact_id, new.id, 0, new.starts_at - interval '2 hours', 'agendado', null)
    on conflict (automation_id, contact_id, appointment_id, step)
    do update set due_at = excluded.due_at, status = 'agendado', claimed_at = null
    where automation_runs.due_at is distinct from excluded.due_at;
  else
    update automation_runs set status = 'cancelado'
    where automation_id = auto_id and contact_id = new.contact_id and appointment_id = new.id and step = 0 and status = 'agendado';
  end if;
  return new;
end $$;
create trigger appointments_lembrete after insert or update of status, starts_at, ends_at on public.appointments
  for each row execute function public.appointments_lembrete();
revoke execute on function public.appointments_lembrete() from public, anon, authenticated;
revoke execute on function public.clients_lembrete_automation() from public, anon, authenticated;
