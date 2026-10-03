-- Canal por passo nas máquinas personalizadas, com E-mail como canal de passo (usa um template da empresa).
-- Compatível com o que existe: um passo SEM "channels" continua saindo por todos os canais da máquina (como na C.1) e as
-- máquinas de sistema não mudam. Um passo COM "channels" (whatsapp/telegram/email, dentro dos canais da máquina) sai só por
-- eles; se tiver e-mail, "email_template_id" aponta para um template da MESMA empresa (referência dentro do JSON, validada
-- aqui; o motor relê o template na hora do envio). "create or replace": nunca se edita uma migration já aplicada.

-- 1) A máquina pode ter e-mail entre os canais (1 a 3) --------------------------------------------------------------
alter table public.automations drop constraint automations_personalizada_check;
alter table public.automations add constraint automations_personalizada_check check (
  (kind = 'personalizada' and not managed
    and trigger_event in ('agendamento_criado', 'compareceu', 'faltou', 'cancelou', 'conversa_encerrada')
    and layer in ('antes', 'durante', 'depois', 'relacionamento', 'integracoes')
    and channels is not null and cardinality(channels) between 1 and 3 and channels <@ array['whatsapp', 'telegram', 'email']::text[]
    and email_template_id is null and audience is null and schedule is null)
  or
  (kind = 'email_marketing' and not managed and trigger_event is null and layer is null
    and channels = array['email']::text[]
    and email_template_id is not null and audience is not null and schedule is not null
    and jsonb_typeof(audience) = 'object' and schedule ->> 'mode' in ('agora', 'agendado', 'recorrente')
    and (min_interval_days is null or min_interval_days between 1 and 365))
  or
  (kind not in ('personalizada', 'email_marketing') and trigger_event is null and layer is null and channels is null and archived_at is null
    and email_template_id is null and audience is null and schedule is null and next_run_at is null)
);

-- 2) Validação dos passos --------------------------------------------------------------------------------------------
create or replace function public.automations_validate_personalizada()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s jsonb;
  ligadas int;
  step_channels text[];
  chat boolean;
  tpl record;
begin
  if new.kind <> 'personalizada' then
    return new;
  end if;
  if jsonb_typeof(new.steps) is distinct from 'array' or jsonb_array_length(new.steps) not between 1 and 3 then
    raise exception 'Uma máquina tem de 1 a 3 passos.';
  end if;
  if new.channels is not null and cardinality(new.channels) <> (select count(distinct c) from unnest(new.channels) c) then
    raise exception 'Os canais da máquina não podem se repetir.';
  end if;
  for s in select * from jsonb_array_elements(new.steps) loop
    if jsonb_typeof(s -> 'delay_minutes') is distinct from 'number' or (s ->> 'delay_minutes') !~ '^[0-9]+$' or (s ->> 'delay_minutes')::numeric > 43200 then
      raise exception 'O atraso de cada passo deve ser um número inteiro de minutos, de 0 a 43200 (30 dias).';
    end if;
    chat := true; -- passo antigo (sem "channels") é de chat
    if s ? 'channels' then
      if jsonb_typeof(s -> 'channels') is distinct from 'array' or jsonb_array_length(s -> 'channels') not between 1 and 3
         or exists (select 1 from jsonb_array_elements(s -> 'channels') e where jsonb_typeof(e) is distinct from 'string') then
        raise exception 'Os canais de cada passo devem ser uma lista de 1 a 3 canais.';
      end if;
      step_channels := array(select jsonb_array_elements_text(s -> 'channels'));
      if cardinality(step_channels) <> (select count(distinct c) from unnest(step_channels) c) then
        raise exception 'Os canais de um passo não podem se repetir.';
      end if;
      if not (step_channels <@ array['whatsapp', 'telegram', 'email']::text[]) or not (step_channels <@ new.channels) then
        raise exception 'O canal de um passo deve ser WhatsApp, Telegram ou E-mail, dentro dos canais da máquina.';
      end if;
      chat := step_channels && array['whatsapp', 'telegram']::text[];
      if 'email' = any (step_channels) then
        if jsonb_typeof(s -> 'email_template_id') is distinct from 'string' or (s ->> 'email_template_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
          raise exception 'Escolha o template do e-mail em cada passo que envia por e-mail.';
        end if;
        select active, archived_at into tpl from email_templates where id = (s ->> 'email_template_id')::uuid and client_id = new.client_id;
        if not found then
          raise exception 'Template de e-mail não encontrado.';
        end if;
        -- Template desativado: não pode ser escolhido nem ligado (novos usos); máquina já ligada segue e o envio pula.
        if (tg_op = 'INSERT' or (new.active and not old.active) or (new.steps is distinct from old.steps))
           and (not tpl.active or tpl.archived_at is not null) then
          raise exception 'O template escolhido está desativado. Escolha outro ou reative-o.';
        end if;
      elsif s ? 'email_template_id' then
        raise exception 'Template de e-mail só vale em passo com E-mail.';
      end if;
    end if;
    if not (s ? 'channels') and 'email' = any (new.channels) then
      raise exception 'Em uma máquina com e-mail, cada passo precisa dos seus canais.';
    end if;
    -- O texto é do chat (WhatsApp/Telegram); passo só de e-mail usa o texto do template e não precisa dele.
    if chat and (jsonb_typeof(s -> 'text') is distinct from 'string' or length(btrim(s ->> 'text')) = 0 or length(s ->> 'text') > 1000) then
      raise exception 'O texto de cada passo deve ter de 1 a 1000 caracteres.';
    end if;
    if not chat and s ? 'text' and (jsonb_typeof(s -> 'text') is distinct from 'string' or length(s ->> 'text') > 1000) then
      raise exception 'O texto de cada passo deve ter de 1 a 1000 caracteres.';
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

-- 3) Gatilho: uma execução por passo × canal DO PASSO (ou da máquina, se o passo não escolheu), mesmo due_at ----------
create or replace function public.custom_machines_spawn(p_client uuid, p_event text, p_contact uuid, p_appointment uuid, p_conversation uuid, p_event_key text)
returns void language plpgsql security definer set search_path = public as $$
declare
  a record;
  i int;
  ch text;
  chans text[];
begin
  for a in
    select id, steps, channels from automations
    where client_id = p_client and kind = 'personalizada' and not managed and trigger_event = p_event and active and archived_at is null
  loop
    -- Uma máquina com problema nunca impede as outras da empresa: cada uma tem a sua proteção.
    begin
      for i in 0 .. jsonb_array_length(a.steps) - 1 loop
        chans := case when jsonb_typeof(a.steps -> i -> 'channels') = 'array'
          then array(select c from jsonb_array_elements_text(a.steps -> i -> 'channels') c where c = any (a.channels))
          else a.channels end;
        foreach ch in array chans loop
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

-- 4) Fila de e-mail: o que nasce de evento de uma máquina vem ANTES das rodadas de E-mail Marketing ------------------
-- (um e-mail de pós-atendimento não pode ficar atrás de uma rodada de milhares de contatos).
create or replace function public.claim_email_marketing_runs(batch int default 50)
returns setof public.automation_runs
language plpgsql security definer set search_path = public as $$
begin
  return query
    update automation_runs
    set status = 'processando', claimed_at = now()
    where id in (
      select r.id from automation_runs r
      join automations a on a.id = r.automation_id
      where ((r.status = 'agendado' and r.due_at <= now())
         or (r.status = 'processando' and r.claimed_at < now() - interval '10 minutes'))
        and r.channel = 'email'
      order by (a.kind = 'personalizada') desc, r.due_at
      limit batch
      for update of r skip locked
    )
    returning *;
end;
$$;
