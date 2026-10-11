-- F40, parte 2: gatilho 'aniversario' das máquinas personalizadas. O banco cria as execuções (mesmo padrão dos demais gatilhos);
-- o motor só processa, com todas as reconferências de sempre (descadastro, silêncio, teto diário, janela de 24h, alcance no canal,
-- cooldown e "parar quando"). Nada muda para as máquinas existentes. Idempotente.

-- 1) 'aniversario' entra na lista de gatilhos ------------------------------------------------------------------------------
-- Mesma definição de 20261205000007 (inclusive NOT VALID, que preserva linhas antigas), só com o gatilho a mais.
alter table public.automations drop constraint automations_personalizada_check;
alter table public.automations add constraint automations_personalizada_check check (
  (kind = 'personalizada' and not managed
    and trigger_event in ('agendamento_criado', 'compareceu', 'faltou', 'cancelou', 'conversa_encerrada', 'aniversario')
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

-- 2) Rotina diária de aniversários ------------------------------------------------------------------------------------------
-- Para cada empresa com máquina de aniversário LIGADA e não arquivada (só essas são consultadas), pega os contatos que fazem
-- aniversário HOJE no fuso da empresa e chama custom_machines_spawn com event_key 'aniversario:AAAA' (ano local). O índice único
-- automation_runs_event_idx (máquina, contato, event_key, passo, canal) garante no máximo uma vez por máquina, contato e ano; por
-- isso a rotina pode rodar de hora em hora o dia todo (nova tentativa, máquina ligada no meio do dia) sem duplicar. O cooldown e
-- o isolamento por empresa são os do próprio spawn.
-- 29/02: igual à visão contact_crm (days_to_birthday): em fevereiro o dia é limitado a 28, então quem nasceu em 29/02 é
-- tratado em 28/02, em todos os anos. Contatos sem data de nascimento e cadastros arquivados por mesclagem ficam de fora.
-- p_now existe só para os testes simularem outra data; o agendamento chama sem argumento.
create or replace function public.custom_machines_birthdays(p_now timestamptz default now())
returns int language plpgsql security definer set search_path = public as $$
declare
  co record;
  c record;
  local_day date;
  n int := 0;
begin
  for co in
    select distinct m.client_id, coalesce(cl.timezone, 'America/Sao_Paulo') as tz
    from automations m join clients cl on cl.id = m.client_id
    where m.kind = 'personalizada' and not m.managed and m.trigger_event = 'aniversario' and m.active and m.archived_at is null
  loop
    local_day := (p_now at time zone co.tz)::date;
    for c in
      select id from contacts
      where client_id = co.client_id and birthday is not null and merged_into is null
        and extract(month from birthday) = extract(month from local_day)
        and least(extract(day from birthday)::int, case when extract(month from birthday) = 2 then 28 else 31 end) = extract(day from local_day)::int
    loop
      -- Um contato com problema nunca impede os outros.
      begin
        perform custom_machines_spawn(co.client_id, 'aniversario', c.id, null, null, 'aniversario:' || extract(year from local_day)::int);
        n := n + 1;
      exception when others then
        raise warning 'aniversários (empresa %, contato %): %', co.client_id, c.id, sqlerrm;
      end;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function public.custom_machines_birthdays(timestamptz) from public, anon, authenticated;

-- 3) Agendamento: de hora em hora, no minuto 5 (SQL puro, sem chamada HTTP nem segredo) ---------------------------------------
-- pg_cron não existe no PGlite dos testes locais: o bloco tolera a ausência (mesmo padrão das migrações de agendador).
do $$
begin
  perform cron.schedule('maquinas-aniversarios', '5 * * * *', $job$select public.custom_machines_birthdays();$job$);
exception when others then
  raise notice 'pg_cron indisponível neste banco (normal em testes locais com PGlite): %', sqlerrm;
end $$;
