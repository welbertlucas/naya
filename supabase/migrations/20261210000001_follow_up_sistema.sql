-- F40: follow-up de contatos sem agendamento como MÁQUINA DE SISTEMA (kind 'lead_sem_agendamento', que já existia reservado no
-- enum de automations). Uma por empresa, DESLIGADA por padrão, com a sequência de dias em automations.steps (jsonb, sem tabela
-- nova): [{ "days": 1, "text": "..." }, ...]. Os dias 1, 3 e 7 são só o padrão: a empresa adiciona, remove e altera os dias
-- pela tela (de 1 a 6 dias, cada um de 1 a 60, sem repetir, em ordem crescente; o gatilho abaixo confere de novo no banco).
-- Gatilho: a conversa de um contato SEM agendamento (qualquer agendamento que não seja cancelado conta como "tem") é encerrada;
-- o banco cria uma execução por dia (due_at = agora + N dias) e o motor processMessage as envia, com as reconferências de
-- sempre (descadastro, silêncio, canal, janela de 24h do WhatsApp) mais o "parar quando" (respondeu em QUALQUER canal, ou
-- agendou depois) e o intervalo mínimo (cooldown) das próprias colunas stop_when / cooldown_days. Idempotente.
-- A linha antiga de demonstração (kind igual, managed = false, "Quem pediu preço e não agendou") não é tocada: o quadro e o
-- gatilho só olham as máquinas de sistema (managed = true).

-- 1) stop_when e cooldown_days também valem para o follow-up ------------------------------------------------------------------
alter table public.automations drop constraint automations_stop_cooldown_check;
alter table public.automations add constraint automations_stop_cooldown_check check (
  (stop_when is null or stop_when <@ array['respondeu', 'agendamento_mudou']::text[])
  and (cooldown_days is null or cooldown_days between 0 and 365)
  and (kind in ('personalizada', 'lead_sem_agendamento') or (stop_when is null and cooldown_days is null))
);

-- 2) Validação da sequência no banco (a tela e a action já validam; esta é a última camada) -------------------------------------
create or replace function public.automations_validate_follow_up()
returns trigger language plpgsql set search_path = public as $$
declare
  s jsonb;
  prev int := 0;
  d int;
begin
  if new.kind <> 'lead_sem_agendamento' or not new.managed then
    return new;
  end if;
  -- Só confere quando a sequência muda (ligar/desligar não mexe nela).
  if tg_op = 'UPDATE' and new.steps is not distinct from old.steps then
    return new;
  end if;
  if jsonb_typeof(new.steps) <> 'array' or jsonb_array_length(new.steps) not between 1 and 6 then
    raise exception 'O follow-up precisa de 1 a 6 dias.';
  end if;
  for s in select * from jsonb_array_elements(new.steps) loop
    if coalesce(jsonb_typeof(s -> 'days'), '') <> 'number' or (s ->> 'days') !~ '^[0-9]+$' then
      raise exception 'Cada dia do follow-up deve ser um número inteiro.';
    end if;
    d := (s ->> 'days')::int;
    if d < 1 or d > 60 then
      raise exception 'Cada dia do follow-up deve ficar entre 1 e 60.';
    end if;
    if d <= prev then
      raise exception 'Os dias do follow-up devem ser diferentes e estar em ordem crescente.';
    end if;
    prev := d;
    if btrim(coalesce(s ->> 'text', '')) = '' or length(s ->> 'text') > 1000 then
      raise exception 'Cada dia do follow-up precisa de uma mensagem de até 1.000 caracteres.';
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists automations_validate_follow_up on public.automations;
create trigger automations_validate_follow_up before insert or update on public.automations
  for each row execute function public.automations_validate_follow_up();
revoke execute on function public.automations_validate_follow_up() from public, anon, authenticated;

-- 3) Uma máquina de follow-up por empresa (nova e existente), desligada, com os dias 1, 3 e 7 -----------------------------------
create or replace function public.clients_follow_up_automation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, managed, steps, stop_when, cooldown_days) values (
    new.id, 'lead_sem_agendamento', 'Follow-up de contatos sem agendamento', false, true,
    '[{"days": 1, "text": "Oi, {primeiro_nome}! Aqui é a {assistente}, da {empresa}. Ontem a gente conversou e eu queria saber se ficou alguma dúvida. Posso te ajudar a agendar?"},
      {"days": 3, "text": "Oi, {primeiro_nome}! Passando para ver se você ainda tem interesse. Se quiser, é só responder por aqui que a gente encontra um horário bom para você."},
      {"days": 7, "text": "Oi, {primeiro_nome}! Esta é a nossa última mensagem sobre isso, para não incomodar. Se quiser agendar ou tirar alguma dúvida, é só responder por aqui."}]'::jsonb,
    array['respondeu', 'agendamento_mudou'], 30
  ) on conflict do nothing;
  return new;
end $$;
drop trigger if exists clients_follow_up on public.clients;
create trigger clients_follow_up after insert on public.clients for each row execute function public.clients_follow_up_automation();
revoke execute on function public.clients_follow_up_automation() from public, anon, authenticated;

insert into public.automations (client_id, kind, name, active, managed, steps, stop_when, cooldown_days)
select c.id, 'lead_sem_agendamento', 'Follow-up de contatos sem agendamento', false, true,
  '[{"days": 1, "text": "Oi, {primeiro_nome}! Aqui é a {assistente}, da {empresa}. Ontem a gente conversou e eu queria saber se ficou alguma dúvida. Posso te ajudar a agendar?"},
    {"days": 3, "text": "Oi, {primeiro_nome}! Passando para ver se você ainda tem interesse. Se quiser, é só responder por aqui que a gente encontra um horário bom para você."},
    {"days": 7, "text": "Oi, {primeiro_nome}! Esta é a nossa última mensagem sobre isso, para não incomodar. Se quiser agendar ou tirar alguma dúvida, é só responder por aqui."}]'::jsonb,
  array['respondeu', 'agendamento_mudou'], 30
from public.clients c
where not exists (select 1 from public.automations a where a.client_id = c.id and a.kind = 'lead_sem_agendamento' and a.managed);

-- 4) Gatilho: conversa encerrada de contato sem agendamento cria uma execução por dia ---------------------------------------------
-- Idempotente pelo índice único das máquinas de sistema (automation_runs_conversation_step_idx: máquina, conversa, passo): reabrir
-- e encerrar a mesma conversa não cria de novo. Com cooldown_days > 0, outra conversa do mesmo contato dentro do intervalo não
-- inicia nova sequência (trava por máquina + contato contra dois fechamentos simultâneos). Um erro aqui nunca impede o
-- encerramento da conversa: vira aviso no log do banco.
create or replace function public.conversations_follow_up()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  a record;
  i int;
  in_cooldown boolean;
begin
  if new.status is distinct from old.status and new.status = 'encerrada' and new.contact_id is not null then
    begin
      select id, steps, cooldown_days into a from automations
        where client_id = new.client_id and kind = 'lead_sem_agendamento' and managed and active limit 1;
      if found and not exists (
        select 1 from appointments where client_id = new.client_id and contact_id = new.contact_id and status <> 'cancelado'
      ) then
        in_cooldown := false;
        if coalesce(a.cooldown_days, 0) > 0 then
          perform pg_advisory_xact_lock(hashtext('follow_up:' || a.id::text || ':' || new.contact_id::text));
          in_cooldown := exists (
            select 1 from automation_runs r
            where r.client_id = new.client_id and r.automation_id = a.id and r.contact_id = new.contact_id
              and r.conversation_id is distinct from new.id
              and r.created_at > now() - make_interval(days => a.cooldown_days)
          );
        end if;
        if not in_cooldown then
          for i in 0 .. jsonb_array_length(a.steps) - 1 loop
            insert into automation_runs (client_id, automation_id, contact_id, conversation_id, step, due_at, status)
            values (new.client_id, a.id, new.contact_id, new.id, i, now() + make_interval(days => (a.steps -> i ->> 'days')::int), 'agendado')
            on conflict (automation_id, conversation_id, step) where conversation_id is not null and event_key is null do nothing;
          end loop;
        end if;
      end if;
    exception when others then
      raise warning 'follow-up (conversa %): %', new.id, sqlerrm;
    end;
  end if;
  return new;
end $$;
drop trigger if exists conversations_follow_up on public.conversations;
create trigger conversations_follow_up after update of status on public.conversations
  for each row execute function public.conversations_follow_up();
revoke execute on function public.conversations_follow_up() from public, anon, authenticated;
