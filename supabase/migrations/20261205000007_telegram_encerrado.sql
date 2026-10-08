-- Telegram encerrado (decisão do dono, 08/10/2026): a Naya não usa mais o Telegram. O CÓDIGO já foi removido (PR chore/remover-telegram);
-- esta migração tira o Telegram das regras do banco SEM apagar nenhum dado histórico.
--
-- PRESERVA (nada é apagado): os 2 canais Telegram, as conversas, as mensagens, contact_identities e as execuções antigas (automation_runs).
-- O QUE MUDA:
--  1) Máquinas personalizadas que usam Telegram (hoje 3, todas da empresa de teste; 1 ligada) são DESLIGADAS e ARQUIVADAS (continuam existindo, não rodam
--     e não podem ser religadas): a regra nova as recusaria. Isto acontece ANTES de trocar as regras, com o gatilho antigo ainda valendo.
--  2) Os canais Telegram viram LEGADOS: status 'desconectado' e settings.legacy = true (o campo "active" não muda; o código já os trata como somente leitura).
--  3) channels_kind_check, automations_personalizada_check e automation_runs_canal_check deixam de listar 'telegram'. As três são NOT VALID de propósito:
--     valem para QUALQUER linha nova ou alterada (ninguém mais cria canal, máquina ou execução de Telegram), e as linhas históricas já gravadas ficam como
--     estão (um UPDATE nessas linhas antigas passa a ser recusado, e é o esperado: histórico congelado). NÃO rodar "validate constraint": falharia de propósito.
--  4) automations_validate_personalizada() (gatilho das máquinas) recriada sem 'telegram'.
--
-- NÃO mexe em migrations já aplicadas. Pré-requisito: nenhum.
--
-- REVERSÃO (reverter primeiro o código; depois este SQL; as máquinas arquivadas voltam só se alguém as restaurar à mão):
--   alter table public.channels drop constraint channels_kind_check;
--   alter table public.channels add constraint channels_kind_check
--     check (kind in ('whatsapp', 'whatsapp_gateway', 'instagram', 'messenger', 'telegram', 'discord', 'google_chat', 'clickup', 'simulado'));
--   alter table public.automations drop constraint automations_personalizada_check;  -- e recriar com o texto da migração 20261128000001
--   alter table public.automation_runs drop constraint automation_runs_canal_check;
--   alter table public.automation_runs add constraint automation_runs_canal_check check (
--     (channel is null and event_key is null) or (channel in ('whatsapp', 'telegram', 'email') and event_key is not null));
--   -- e recriar automations_validate_personalizada() com o texto da migração 20261128000001.

-- 1) Máquinas com Telegram: desligar e arquivar (antes de trocar as regras) -------------------------------------------------------------
update public.automations
   set active = false, archived_at = coalesce(archived_at, now())
 where kind = 'personalizada'
   and (channels @> array['telegram']::text[] or steps::text like '%"telegram"%')
   and (active or archived_at is null);

-- 2) Canais Telegram: legados (nada é apagado) ----------------------------------------------------------------------------------------
update public.channels
   set status = 'desconectado',
       settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('legacy', true, 'legacy_reason', 'telegram_encerrado')
 where kind = 'telegram'
   and coalesce(settings ->> 'legacy', 'false') <> 'true'; -- só os que ainda não foram marcados (rodar de novo não toca nas linhas já congeladas)

-- 3) Regras: sem 'telegram' (NOT VALID: vale para linhas novas/alteradas; o histórico fica) ------------------------------------------
alter table public.channels drop constraint channels_kind_check;
alter table public.channels add constraint channels_kind_check
  check (kind in ('whatsapp', 'whatsapp_gateway', 'instagram', 'messenger', 'discord', 'google_chat', 'clickup', 'simulado')) not valid;

alter table public.automations drop constraint automations_personalizada_check;
alter table public.automations add constraint automations_personalizada_check check (
  (kind = 'personalizada' and not managed
    and trigger_event in ('agendamento_criado', 'compareceu', 'faltou', 'cancelou', 'conversa_encerrada')
    and layer in ('antes', 'durante', 'depois', 'relacionamento', 'integracoes')
    and channels is not null and cardinality(channels) between 1 and 3 and channels <@ array['whatsapp', 'email']::text[]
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
) not valid;

alter table public.automation_runs drop constraint automation_runs_canal_check;
alter table public.automation_runs add constraint automation_runs_canal_check check (
  (channel is null and event_key is null) or (channel in ('whatsapp', 'email') and event_key is not null)
) not valid;

-- 4) Gatilho de validação das máquinas, sem 'telegram' -------------------------------------------------------------------------------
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
      if not (step_channels <@ array['whatsapp', 'email']::text[]) or not (step_channels <@ new.channels) then
        raise exception 'O canal de um passo deve ser WhatsApp ou E-mail, dentro dos canais da máquina.';
      end if;
      chat := step_channels && array['whatsapp']::text[];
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
    -- O texto é do chat (WhatsApp); passo só de e-mail usa o texto do template e não precisa dele.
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
