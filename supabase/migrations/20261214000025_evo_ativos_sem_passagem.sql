-- Conector EVO, máquina "Ativos sem passagem" (docs/DESENHO_CONECTOR_EVO.md, decisões H5 e H6, aprovadas em 27/10/2026): uma máquina de sistema (kind 'ativos_sem_passagem'),
-- uma por empresa que tem conector EVO, criada junto com o conector, DESLIGADA. Ligada, a Naya manda uma mensagem a cada aluno ATIVO no EVO que ficou N dias sem passar na catraca
-- (N de 3 a 90, o dono escolhe; padrão 14), uma mensagem por ausência: só volta a valer depois que o aluno passar de novo.
--   steps[0] guarda o texto e os dias: [{"text": "...", "days": 14}]. A execução de cada mensagem é uma linha de automation_runs (event_key = "ausencia:<data da última passagem>", que garante
--   uma só por ausência), criada pelo conector depois de cada leitura do EVO e enviada pelo motor das máquinas (opt-out, silêncio, horário de funcionamento, modo teste, teto diário).
--   evo_connectors.absence_since: o dia (no fuso da empresa) em que a máquina foi ligada pela última vez. Só entra quem completa os N dias DEPOIS desse dia: ligar a máquina não manda
--   de uma vez uma mensagem a todos os alunos que já estavam ausentes (mesma ideia do charge_since da cobrança).
-- Depende da migration 20261214000021 (máquina "Cobrança recusada (EVO)"): o tipo novo entra na lista de tipos que ela deixou.
-- Rollback: supabase/rollbacks/20261214000025_evo_ativos_sem_passagem.down.sql

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'evo_connectors' and column_name = 'charge_since') then
    raise exception 'Aplique antes a migration 20261214000021 (máquina Cobrança recusada do EVO).';
  end if;
end $$;

-- 1) Tipo novo de máquina ---------------------------------------------------------------------------------------------------------------
alter table public.automations drop constraint automations_kind_check;
alter table public.automations add constraint automations_kind_check
  check (kind in ('lead_sem_agendamento', 'confirmacao', 'lembrete', 'falta', 'falta_deteccao', 'reativacao', 'aniversario', 'nps', 'encerramento', 'personalizada', 'email_marketing', 'cobranca_evo', 'ativos_sem_passagem'));

-- Só existe como máquina de sistema, com um passo: texto de 1 a 1000 caracteres e de 3 a 90 dias. Sem pesquisa, "parar quando" nem intervalo (o "uma por ausência" é do event_key).
alter table public.automations add constraint automations_ativos_sem_passagem_check check (
  kind <> 'ativos_sem_passagem' or (
    managed and survey_id is null and stop_when is null and cooldown_days is null
    and jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) = 1
    and case when jsonb_typeof(steps -> 0 -> 'text') = 'string' then char_length(btrim(steps -> 0 ->> 'text')) between 1 and 1000 else false end
    and case when jsonb_typeof(steps -> 0 -> 'days') = 'number' then (steps -> 0 ->> 'days') ~ '^[0-9]{1,2}$' and (steps -> 0 ->> 'days')::int between 3 and 90 else false end
  )
);

-- 2) Desde quando a máquina está ligada -------------------------------------------------------------------------------------------------
alter table public.evo_connectors add column absence_since date;

-- 3) A máquina nasce com o conector (e para os conectores que já existem), desligada ----------------------------------------------------
create or replace function public.evo_connectors_ausencia_machine()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, managed, steps) values (
    new.client_id, 'ativos_sem_passagem', 'Ativos sem passagem (EVO)', false, true,
    jsonb_build_array(jsonb_build_object('text', E'Oi, {primeiro_nome}! Sentimos sua falta por aqui: já faz {dias} dias que você não passa na academia. Está tudo bem? Se precisar de ajuda para voltar à rotina, é só responder esta mensagem.', 'days', 14)))
    on conflict do nothing;
  return new;
end $$;
create trigger evo_connectors_ausencia_machine after insert on public.evo_connectors
  for each row execute function public.evo_connectors_ausencia_machine();
revoke execute on function public.evo_connectors_ausencia_machine() from public, anon, authenticated;

insert into public.automations (client_id, kind, name, active, managed, steps)
select distinct e.client_id, 'ativos_sem_passagem', 'Ativos sem passagem (EVO)', false, true,
  jsonb_build_array(jsonb_build_object('text', E'Oi, {primeiro_nome}! Sentimos sua falta por aqui: já faz {dias} dias que você não passa na academia. Está tudo bem? Se precisar de ajuda para voltar à rotina, é só responder esta mensagem.', 'days', 14))
from public.evo_connectors e
where not exists (select 1 from public.automations a where a.client_id = e.client_id and a.kind = 'ativos_sem_passagem' and a.managed);

-- 4) Ligar a máquina marca o dia em todos os conectores EVO da empresa ------------------------------------------------------------------
create or replace function public.automations_ativos_sem_passagem_on()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'ativos_sem_passagem' and new.active and not old.active then
    update evo_connectors e set absence_since = (now() at time zone coalesce(c.timezone, 'America/Sao_Paulo'))::date
      from clients c where c.id = e.client_id and e.client_id = new.client_id;
  end if;
  return new;
end $$;
create trigger automations_ativos_sem_passagem_on after update of active on public.automations
  for each row execute function public.automations_ativos_sem_passagem_on();
revoke execute on function public.automations_ativos_sem_passagem_on() from public, anon, authenticated;
