-- Detecção automática de falta + reengajamento opcional. Duas responsabilidades separadas, de propósito:
-- (1) marcar "faltou" acontece sempre, sozinho, nunca depende de a empresa ter ligado alguma automação;
-- (2) o reengajamento (mensagem depois da falta) é opcional e só roda se existir uma automação kind='falta'
-- ativa — e só é CRIADO depois que a falta já foi corrigida de verdade (nunca o contrário).
--
-- Novo estado "concluido" em automation_runs: tarefa de sistema que teve efeito real mas não mandou mensagem
-- nenhuma (corrigir um status não é "enviar"). Conferido antes de criar: a única consulta no projeto que lê
-- automation_runs.status (nps_report, em 3 migrations) já filtra por kind='nps' ao mesmo tempo — não depende do
-- conjunto de valores do enum, então adicionar um estado novo não quebra nada existente.
alter table public.automation_runs drop constraint automation_runs_status_check;
alter table public.automation_runs add constraint automation_runs_status_check
  check (status in ('agendado', 'processando', 'enviado', 'concluido', 'pulado', 'cancelado', 'falhou'));

-- Novo kind de automação, reservado para a tarefa de sistema da detecção de falta — nunca editável, nunca
-- aparece em nenhuma tela de automações (se um dia existir uma, ela deve filtrar este kind de fora da lista).
alter table public.automations drop constraint automations_kind_check;
alter table public.automations add constraint automations_kind_check
  check (kind in ('lead_sem_agendamento', 'confirmacao', 'lembrete', 'falta', 'falta_deteccao', 'reativacao', 'aniversario', 'nps'));

-- Toda empresa ganha a automação de sistema da detecção sozinha, assim que é criada — mesmo padrão já usado para
-- o grupo "Geral" do chat da equipe (team_rooms_general). "on conflict do nothing" é só defensivo: num insert de
-- cliente novo nunca existe conflito de verdade (não há unique(client_id, kind) — de propósito, uma empresa pode
-- ter mais de uma automação do mesmo kind configurável; só a de sistema precisa ser única, e isso é garantido
-- por ela só ser criada aqui, nunca pela tela de automações, que ainda nem existe).
create or replace function public.clients_falta_deteccao_automation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active) values (new.id, 'falta_deteccao', 'Detecção de falta (sistema)', true) on conflict do nothing;
  return new;
end $$;
create trigger clients_falta_deteccao after insert on public.clients for each row execute function public.clients_falta_deteccao_automation();
insert into public.automations (client_id, kind, name, active)
  select c.id, 'falta_deteccao', 'Detecção de falta (sistema)', true from public.clients c
  where not exists (select 1 from public.automations a where a.client_id = c.id and a.kind = 'falta_deteccao');

-- Cria/atualiza/cancela a tarefa de detecção sempre que um agendamento é criado ou muda de status/horário — não
-- depende de nenhum código em TypeScript lembrar de fazer isso (createAppointment, bookingChat, change_appointment
-- e qualquer coisa futura, como o AppointmentSync do Naya Connect, passam todos por aqui automaticamente).
--
-- Nunca escreve de volta em appointments (zero risco de recursão — mesmo cuidado dos triggers já existentes,
-- appointments_track e appointments_referrals, que também só escrevem em outras tabelas). Se por algum motivo a
-- automação de sistema não existir ainda para a empresa (não deveria acontecer, mas é defensivo), não falha a
-- transação do agendamento por causa disto — a detecção é infraestrutura de apoio, nunca pode travar o booking.
create or replace function public.appointments_falta_deteccao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  sys_id uuid;
begin
  if tg_op = 'UPDATE' and new.status = old.status and new.starts_at = old.starts_at and new.ends_at = old.ends_at then
    return new; -- "update of" dispara pela coluna estar no SET, não só quando o valor muda de verdade
  end if;
  select id into sys_id from automations where client_id = new.client_id and kind = 'falta_deteccao' limit 1;
  if sys_id is null then
    return new;
  end if;
  if new.status in ('marcado', 'confirmado') then
    -- Cria na primeira vez; numa remarcação (ends_at muda) ou numa reabertura (change_appointment já devolve um
    -- cancelado/faltou pra "marcado" ao remarcar), atualiza a MESMA linha pro novo horário — nunca duplica,
    -- graças à unique (automation_id, contact_id, appointment_id, step) que já existe desde a tabela original.
    insert into automation_runs (client_id, automation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
    values (new.client_id, sys_id, new.contact_id, new.id, 0, new.ends_at + interval '30 minutes', 'agendado', null)
    on conflict (automation_id, contact_id, appointment_id, step)
    do update set due_at = excluded.due_at, status = 'agendado', claimed_at = null;
  else
    -- Compareceu/cancelado/faltou (manual ou por remarcação pra um estado final): cancela a tarefa pendente, se
    -- ainda não foi reivindicada ("agendado" apenas — nunca mexe numa que já está "processando", que pode ser
    -- esta mesma execução da detecção acabando de marcar faltou agora mesmo).
    update automation_runs set status = 'cancelado'
    where automation_id = sys_id and contact_id = new.contact_id and appointment_id = new.id and step = 0 and status = 'agendado';
  end if;
  return new;
end $$;
create trigger appointments_falta_deteccao after insert or update of status, starts_at, ends_at on public.appointments
  for each row execute function public.appointments_falta_deteccao();
revoke execute on function public.appointments_falta_deteccao() from public, anon, authenticated;
revoke execute on function public.clients_falta_deteccao_automation() from public, anon, authenticated;
