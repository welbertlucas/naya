-- Fase C.1: máquinas criadas pelo usuário (kind = 'personalizada'), com WhatsApp e Telegram.
-- Desenho: docs/FASE_C_MAQUINAS_PERSONALIZADAS.md. Nada aqui muda o comportamento das 5 máquinas de sistema
-- (confirmacao, lembrete, encerramento, falta_deteccao, nps): as colunas novas ficam nulas nelas e os processadores
-- continuam os mesmos. "create or replace": nunca se edita uma migration já aplicada.

-- 1) Tipo novo e colunas da máquina ----------------------------------------------------------------------------
alter table public.automations drop constraint automations_kind_check;
alter table public.automations add constraint automations_kind_check
  check (kind in ('lead_sem_agendamento', 'confirmacao', 'lembrete', 'falta', 'falta_deteccao', 'reativacao', 'aniversario', 'nps', 'encerramento', 'personalizada'));

alter table public.automations
  add column trigger_event text,          -- gatilho (só personalizada)
  add column layer text,                  -- camada do quadro (só personalizada)
  add column description text,
  add column channels text[],             -- canais de envio, independentes entre si (só personalizada); nulo = comportamento atual das de sistema
  add column archived_at timestamptz,     -- arquivar não apaga: preserva o histórico e permite restaurar
  add column archived_by_name text,
  add column created_by_name text,
  add column updated_by_name text,
  add column updated_at timestamptz not null default now();

-- Personalizada exige gatilho, camada e 1–2 canais (WhatsApp/Telegram; e-mail é a C.2) e nunca é de sistema.
-- Os demais tipos não usam nenhuma dessas colunas.
alter table public.automations add constraint automations_personalizada_check check (
  (kind = 'personalizada' and not managed
    and trigger_event in ('agendamento_criado', 'compareceu', 'faltou', 'cancelou', 'conversa_encerrada')
    and layer in ('antes', 'durante', 'depois', 'relacionamento', 'integracoes')
    and channels is not null and cardinality(channels) between 1 and 2 and channels <@ array['whatsapp', 'telegram']::text[])
  or
  (kind <> 'personalizada' and trigger_event is null and layer is null and channels is null and archived_at is null)
);
-- Nome único por empresa entre as personalizadas não arquivadas.
create unique index automations_personalizada_nome_idx on public.automations (client_id, lower(name))
  where kind = 'personalizada' and archived_at is null;

-- 2) Execuções por canal ---------------------------------------------------------------------------------------
-- Uma execução por passo × canal, todas com o mesmo due_at; event_key identifica o evento que as originou
-- (id do agendamento ou da conversa). Nulos nas execuções de sistema.
alter table public.automation_runs add column channel text, add column event_key text;
alter table public.automation_runs add constraint automation_runs_canal_check check (
  (channel is null and event_key is null) or (channel in ('whatsapp', 'telegram') and event_key is not null)
);
create unique index automation_runs_event_idx on public.automation_runs (automation_id, contact_id, event_key, step, channel)
  where event_key is not null;

-- Os dois índices únicos das máquinas de sistema passam a valer só para execuções SEM event_key: do contrário, o
-- mesmo passo enviado por dois canais (mesmo agendamento ou mesma conversa) bateria neles. Para as de sistema
-- (event_key sempre nulo) a regra é idêntica à de antes.
drop index public.automation_runs_appointment_step_idx;
drop index public.automation_runs_conversation_step_idx;
create unique index automation_runs_appointment_step_idx on public.automation_runs (automation_id, contact_id, appointment_id, step)
  nulls not distinct where conversation_id is null and event_key is null;
create unique index automation_runs_conversation_step_idx on public.automation_runs (automation_id, conversation_id, step)
  where conversation_id is not null and event_key is null;

-- Os "on conflict" dos gatilhos de sistema precisam repetir o predicado do índice. Em vez de recopiar 7 funções
-- (e arriscar divergir do corpo atual), reescreve só a cláusula "on conflict (...) where conversation_id is [not] null".
do $$
declare
  fn text;
  oid_ oid;
  old_def text;
  new_def text;
begin
  foreach fn in array array['appointments_falta_deteccao', 'appointments_lembrete', 'appointments_confirmacao',
    'messages_encerramento', 'conversations_encerramento', 'conversations_nps', 'appointments_nps'] loop
    select p.oid into oid_ from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = fn;
    if oid_ is null then raise exception 'função % não encontrada', fn; end if;
    old_def := pg_get_functiondef(oid_);
    new_def := regexp_replace(old_def, '(on conflict \([^)]*\) where conversation_id is (?:not )?null)', '\1 and event_key is null', 'g');
    if new_def = old_def then raise exception 'função %: nenhum "on conflict" reescrito', fn; end if;
    execute new_def;
  end loop;
end $$;

-- 3) Proteções no banco (a tela é só a primeira camada) ---------------------------------------------------------
-- kind passa a ser imutável em qualquer automação; "managed" continua como antes.
create or replace function public.automations_protect_managed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.managed and exists (select 1 from clients where id = old.client_id) then
      raise exception 'Automação de sistema não pode ser excluída enquanto a empresa existir.';
    end if;
    return old;
  end if;
  if new.managed is distinct from old.managed or (old.managed and new.kind is distinct from old.kind) then
    raise exception 'Automação de sistema não pode mudar de tipo nem deixar de ser de sistema.';
  end if;
  if new.kind is distinct from old.kind then
    raise exception 'O tipo de uma máquina não pode ser alterado.';
  end if;
  return new;
end $$;

-- Regras das personalizadas: até 3 passos (texto até 1.000 caracteres, atraso de 0 a 30 dias), até 20 ligadas por
-- empresa, arquivada nunca fica ligada.
create or replace function public.automations_validate_personalizada()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s jsonb;
  ligadas int;
begin
  if new.kind <> 'personalizada' then
    return new;
  end if;
  if jsonb_typeof(new.steps) is distinct from 'array' or jsonb_array_length(new.steps) not between 1 and 3 then
    raise exception 'Uma máquina tem de 1 a 3 passos.';
  end if;
  for s in select * from jsonb_array_elements(new.steps) loop
    if jsonb_typeof(s -> 'text') is distinct from 'string' or length(btrim(s ->> 'text')) = 0 or length(s ->> 'text') > 1000 then
      raise exception 'O texto de cada passo deve ter de 1 a 1000 caracteres.';
    end if;
    if jsonb_typeof(s -> 'delay_minutes') is distinct from 'number' or (s ->> 'delay_minutes') !~ '^[0-9]+$' or (s ->> 'delay_minutes')::numeric > 43200 then
      raise exception 'O atraso de cada passo deve ser um número inteiro de minutos, de 0 a 43200 (30 dias).';
    end if;
  end loop;
  if new.active and new.archived_at is not null then
    raise exception 'Uma máquina arquivada não pode ficar ligada. Restaure antes.';
  end if;
  if new.active then
    if tg_op = 'UPDATE' then
      if old.active then
        new.updated_at := now();
        return new; -- já estava ligada: não conta de novo
      end if;
    end if;
    perform pg_advisory_xact_lock(hashtext('maquinas:' || new.client_id::text));
    select count(*) into ligadas from automations
      where client_id = new.client_id and kind = 'personalizada' and active and archived_at is null and id <> new.id;
    if ligadas >= 20 then
      raise exception 'Limite de 20 máquinas ligadas por empresa. Desligue ou arquive uma antes.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger automations_validate_personalizada before insert or update on public.automations
  for each row execute function public.automations_validate_personalizada();
revoke execute on function public.automations_validate_personalizada() from public, anon, authenticated;

-- Arquivar cancela só o futuro (execuções ainda "agendado"); o histórico (enviado, pulado, falhou) fica intacto.
create or replace function public.automations_archive_cancels_future()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update automation_runs set status = 'cancelado', reason = 'Máquina arquivada.'
  where automation_id = new.id and status = 'agendado';
  return new;
end $$;
create trigger automations_archive_cancels_future after update of archived_at on public.automations
  for each row when (old.archived_at is null and new.archived_at is not null)
  execute function public.automations_archive_cancels_future();
revoke execute on function public.automations_archive_cancels_future() from public, anon, authenticated;

-- Pela sessão: personalizada nasce desligada, não arquivada e não de sistema; ninguém apaga máquina (só a
-- manutenção por serviço). Apagar uma empresa continua funcionando: o cascade não passa por esta policy.
create policy "personalizada nasce desligada" on public.automations as restrictive for insert
  with check (kind <> 'personalizada' or (not managed and not active and archived_at is null));
create policy "sessao nao apaga maquina" on public.automations as restrictive for delete using (false);

-- 4) Gatilhos: o banco cria as execuções, o motor só processa (mesmo padrão das de sistema) ----------------------
-- Uma execução por passo × canal, todas com o mesmo due_at. Só personalizada ligada e não arquivada; "kind" e
-- "managed" explícitos. Idempotente pelo índice único automation_runs_event_idx.
create or replace function public.custom_machines_spawn(p_client uuid, p_event text, p_contact uuid, p_appointment uuid, p_conversation uuid, p_event_key text)
returns void language plpgsql security definer set search_path = public as $$
declare
  a record;
  i int;
  ch text;
begin
  for a in
    select id, steps, channels from automations
    where client_id = p_client and kind = 'personalizada' and not managed and trigger_event = p_event and active and archived_at is null
  loop
    -- Uma máquina com problema nunca impede as outras da empresa: cada uma tem a sua proteção.
    begin
      for i in 0 .. jsonb_array_length(a.steps) - 1 loop
        foreach ch in array a.channels loop
          insert into automation_runs (client_id, automation_id, contact_id, appointment_id, conversation_id, step, due_at, status, channel, event_key)
          values (p_client, a.id, p_contact, p_appointment, p_conversation, i,
            now() + make_interval(mins => coalesce((a.steps -> i ->> 'delay_minutes')::int, 0)), 'agendado', ch, p_event_key)
          on conflict (automation_id, contact_id, event_key, step, channel) where event_key is not null do nothing;
        end loop;
      end loop;
    exception when others then
      raise warning 'máquina personalizada %: não foi possível criar as execuções: %', a.id, sqlerrm;
    end;
  end loop;
end $$;
revoke execute on function public.custom_machines_spawn(uuid, text, uuid, uuid, uuid, text) from public, anon, authenticated;

-- Um erro aqui nunca pode derrubar o agendamento nem o encerramento da conversa: vira aviso no log do banco.
create or replace function public.appointments_custom_machines()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  ev text;
begin
  if tg_op = 'INSERT' then
    ev := 'agendamento_criado';
  elsif new.status is distinct from old.status then
    ev := case new.status when 'compareceu' then 'compareceu' when 'faltou' then 'faltou' when 'cancelado' then 'cancelou' end;
  end if;
  if ev is null then
    return new;
  end if;
  begin
    perform custom_machines_spawn(new.client_id, ev, new.contact_id, new.id, null, new.id::text);
  exception when others then
    raise warning 'máquinas personalizadas (agendamento %): %', new.id, sqlerrm;
  end;
  return new;
end $$;
create trigger appointments_custom_machines after insert or update of status on public.appointments
  for each row execute function public.appointments_custom_machines();

create or replace function public.conversations_custom_machines()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'encerrada' and old.status is distinct from new.status then
    begin
      perform custom_machines_spawn(new.client_id, 'conversa_encerrada', new.contact_id, null, new.id, new.id::text);
    exception when others then
      raise warning 'máquinas personalizadas (conversa %): %', new.id, sqlerrm;
    end;
  end if;
  return new;
end $$;
create trigger conversations_custom_machines after update of status on public.conversations
  for each row execute function public.conversations_custom_machines();
revoke execute on function public.appointments_custom_machines() from public, anon, authenticated;
revoke execute on function public.conversations_custom_machines() from public, anon, authenticated;
