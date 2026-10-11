-- F40, parte 1: "parar quando" (stop_when) e intervalo mínimo entre envios (cooldown_days) das máquinas personalizadas.
-- Só as colunas e o cooldown no spawn ficam no banco; o stop_when é reconferido NA HORA do envio pelo motor
-- (src/lib/machine-stop.ts), junto com as demais reconferências (descadastro, silêncio, gatilho, teto diário).
-- Nada muda para quem não preencher: stop_when e cooldown_days nulos = comportamento atual. Idempotente.

-- 1) Colunas e limites ------------------------------------------------------------------------------------------------
alter table public.automations
  add column if not exists stop_when text[],      -- subconjunto de {respondeu, agendamento_mudou}; nulo = não para por isso
  add column if not exists cooldown_days int;     -- dias sem novas execuções da MESMA máquina para o mesmo contato; nulo = sem cooldown

alter table public.automations drop constraint if exists automations_stop_cooldown_check;
alter table public.automations add constraint automations_stop_cooldown_check check (
  (stop_when is null or stop_when <@ array['respondeu', 'agendamento_mudou']::text[])
  and (cooldown_days is null or cooldown_days between 0 and 365)
  and (kind = 'personalizada' or (stop_when is null and cooldown_days is null))
);

-- 2) Cooldown no spawn ------------------------------------------------------------------------------------------------
-- Mesmo corpo da versão de 20261128000001, com uma checagem a mais por máquina: com cooldown_days > 0, se o contato já
-- teve execução DESTA máquina criada nos últimos N dias (de outro evento), esta máquina não cria nada. Conta a criação da
-- execução, não o envio (decisão do F40). A trava por máquina + contato (só quando há cooldown) evita que dois eventos
-- simultâneos passem juntos pela checagem; não bloqueia outras máquinas, outros contatos nem outras empresas.
create or replace function public.custom_machines_spawn(p_client uuid, p_event text, p_contact uuid, p_appointment uuid, p_conversation uuid, p_event_key text)
returns void language plpgsql security definer set search_path = public as $$
declare
  a record;
  i int;
  ch text;
  chans text[];
  in_cooldown boolean;
begin
  for a in
    select id, steps, channels, cooldown_days from automations
    where client_id = p_client and kind = 'personalizada' and not managed and trigger_event = p_event and active and archived_at is null
  loop
    -- Uma máquina com problema nunca impede as outras da empresa: cada uma tem a sua proteção.
    begin
      in_cooldown := false;
      if coalesce(a.cooldown_days, 0) > 0 then
        perform pg_advisory_xact_lock(hashtext('maquina_cooldown:' || a.id::text || ':' || p_contact::text));
        in_cooldown := exists (
          select 1 from automation_runs r
          where r.client_id = p_client and r.automation_id = a.id and r.contact_id = p_contact
            and r.event_key is distinct from p_event_key
            and r.created_at > now() - make_interval(days => a.cooldown_days)
        );
      end if;
      if not in_cooldown then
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
      end if;
    exception when others then
      raise warning 'máquina personalizada %: não foi possível criar as execuções: %', a.id, sqlerrm;
    end;
  end loop;
end $$;
revoke execute on function public.custom_machines_spawn(uuid, text, uuid, uuid, uuid, text) from public, anon, authenticated;
