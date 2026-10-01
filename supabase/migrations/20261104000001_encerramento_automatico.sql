-- Encerramento automático de conversa por inatividade. Duas fases, mesma automação (kind='encerramento'):
-- Step 0 (aviso, 20min depois da última mensagem REAL do cliente) e Step 1 (fecha, 15min depois do envio do
-- aviso, sem mandar mensagem). Só atua em conversas status='ia' — nunca mexe com humano atendendo.
--
-- automation_runs ainda não tinha conversation_id (só appointment_id): a unique existente (automation_id,
-- contact_id, appointment_id, step), com "nulls not distinct", colidiria entre duas conversas do mesmo contato
-- (ex.: WhatsApp e site), já que as duas teriam appointment_id nulo. Confirmado testando de verdade (não só no
-- desenho): o INSERT do encerramento batia nessa constraint ANTES do "on conflict" do índice novo sequer entrar
-- em ação — "on conflict" só resolve conflito contra o índice que ele mira, não contra outras unicidades da
-- mesma tabela. Por isso a constraint antiga precisa virar um índice parcial (só se aplica quando
-- conversation_id é nulo, que é sempre o caso pra falta_deteccao/lembrete/confirmacao — nenhum deles usa
-- conversation_id); o comportamento dos três continua idêntico, só muda a forma técnica da unicidade.
alter table public.automation_runs add column conversation_id uuid references public.conversations (id) on delete cascade;
alter table public.automation_runs drop constraint automation_runs_automation_id_contact_id_appointment_id_ste_key;
create unique index automation_runs_appointment_step_idx on public.automation_runs (automation_id, contact_id, appointment_id, step)
  nulls not distinct where conversation_id is null;
create unique index automation_runs_conversation_step_idx on public.automation_runs (automation_id, conversation_id, step)
  where conversation_id is not null;
-- Reaproveita o mecanismo já existente (base migration) que adiciona a chave composta (client_id, conversation_id)
-- -> conversations(client_id, id) automaticamente para toda FK de uma coluna só além de client_id — mesma proteção
-- estrutural contra cruzar empresa que todas as outras tabelas multi-tenant já têm.
select public.add_tenant_keys();

-- Os três triggers de appointments (falta_deteccao, lembrete, confirmacao) miravam a constraint antiga no "on
-- conflict". Eles nunca usam conversation_id (sempre nulo nas linhas que criam), então a condição nova é sempre
-- verdadeira pra eles — só precisa aparecer no alvo do conflito pra casar com o índice parcial que a substituiu.
-- Mesmo corpo de função de cada um, recriado via "create or replace" (nunca se edita uma migration já aplicada).
create or replace function public.appointments_falta_deteccao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  sys_id uuid;
begin
  if tg_op = 'UPDATE' and new.status = old.status and new.starts_at = old.starts_at and new.ends_at = old.ends_at then
    return new;
  end if;
  select id into sys_id from automations where client_id = new.client_id and kind = 'falta_deteccao' limit 1;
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
  select id into auto_id from automations where client_id = new.client_id and kind = 'lembrete' limit 1;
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
  select id into auto_id from automations where client_id = new.client_id and kind = 'confirmacao' limit 1;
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

alter table public.automations drop constraint automations_kind_check;
alter table public.automations add constraint automations_kind_check
  check (kind in ('lead_sem_agendamento', 'confirmacao', 'lembrete', 'falta', 'falta_deteccao', 'reativacao', 'aniversario', 'nps', 'encerramento'));

-- Toda empresa ganha a automação "Encerramento por inatividade" sozinha, desligada por padrão — mesmo padrão de
-- lembrete/confirmacao (sem tela pra configurar ainda). O texto do aviso fica em automations.steps, nunca
-- hardcoded no motor.
create or replace function public.clients_encerramento_automation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, steps) values (
    new.id, 'encerramento', 'Encerramento por inatividade', false,
    jsonb_build_array(jsonb_build_object('text', 'Oi! 😊 Como não tivemos mais retorno, vou encerrar nosso atendimento por enquanto. Se precisar de alguma coisa, é só me chamar novamente. Estou à disposição!'))
  ) on conflict do nothing;
  return new;
end $$;
create trigger clients_encerramento after insert on public.clients for each row execute function public.clients_encerramento_automation();
insert into public.automations (client_id, kind, name, active, steps)
  select c.id, 'encerramento', 'Encerramento por inatividade', false,
    jsonb_build_array(jsonb_build_object('text', 'Oi! 😊 Como não tivemos mais retorno, vou encerrar nosso atendimento por enquanto. Se precisar de alguma coisa, é só me chamar novamente. Estou à disposição!'))
  from public.clients c
  where not exists (select 1 from public.automations a where a.client_id = c.id and a.kind = 'encerramento');

-- Mensagem do cliente (direction='in'): só conta pra conversa que ainda está com a IA. Reagenda (ou cria) o aviso
-- pra 20min a partir de AGORA (que é exatamente a última mensagem real do cliente) e cancela um fechamento (step 1)
-- que porventura já estivesse pendente — o cliente voltou a falar, não faz sentido fechar.
--
-- "do update ... where due_at is distinct" evita resetar/reabrir um aviso que já foi concluído por outro motivo;
-- na prática aqui isso quase não acontece (toda vez que o cliente fala de novo é legítimo reagendar), mas mantém
-- o mesmo cuidado do lembrete/confirmacao por segurança caso o motor esteja processando esta linha neste instante.
create or replace function public.messages_encerramento()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
  conv_status text;
  conv_contact uuid;
begin
  select id into auto_id from automations where client_id = new.client_id and kind = 'encerramento' limit 1;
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
create trigger messages_encerramento after insert on public.messages
  for each row when (new.direction = 'in') execute function public.messages_encerramento();

-- Transições de status da conversa: equipe assume -> cancela qualquer tarefa de encerramento pendente (nunca
-- encerra automaticamente com humano atendendo). Equipe devolve pra IA -> cancela sobras e recria o aviso a
-- partir do tempo REAL de silêncio do cliente (não "agora + 20min"): se o cliente já estava calado há mais de
-- 20min quando a conversa voltou pra IA, a tarefa já nasce vencida e é pega no próximo ciclo do motor.
create or replace function public.conversations_encerramento()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
  last_in timestamptz;
begin
  if new.status = old.status then
    return new; -- "update of status" dispara pela coluna estar no SET, não só quando o valor muda de verdade
  end if;
  select id into auto_id from automations where client_id = new.client_id and kind = 'encerramento' limit 1;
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
create trigger conversations_encerramento after update of status on public.conversations
  for each row execute function public.conversations_encerramento();

revoke execute on function public.clients_encerramento_automation() from public, anon, authenticated;
revoke execute on function public.messages_encerramento() from public, anon, authenticated;
revoke execute on function public.conversations_encerramento() from public, anon, authenticated;
