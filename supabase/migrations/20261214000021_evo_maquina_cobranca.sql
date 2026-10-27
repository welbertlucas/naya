-- Conector EVO, fatia 1 das máquinas (docs/DESENHO_CONECTOR_EVO.md, seção 9c, decisões G1, G2 e H3 aprovadas em 27/10/2026).
--   Máquina de sistema "Cobrança recusada (EVO)" (kind 'cobranca_evo'): uma por empresa que tem conector EVO, criada junto com o conector, DESLIGADA.
--   Ligada, o conector põe as dívidas recusadas na lista de Cobranças; desligada, ninguém entra na lista (o espelho e os contatos continuam).
--   Ela nunca envia nada: o envio sai pela tela de Cobranças, com a aprovação do dono (G2). Não cria automation_runs.
--   evo_connectors.charge_since: o dia (no fuso da empresa) em que a máquina foi ligada pela última vez. Só entram dívidas com vencimento a partir
--   do maior entre start_date (E4) e charge_since: ligar a máquina não traz de uma vez as dívidas do tempo em que ela ficou desligada.
--   Quem grava charge_since: só o gatilho abaixo, quando a máquina passa de desligada para ligada.
-- Rollback: supabase/rollbacks/20261214000021_evo_maquina_cobranca.down.sql

-- 1) Tipo novo de máquina ---------------------------------------------------------------------------------------------------------------
alter table public.automations drop constraint automations_kind_check;
alter table public.automations add constraint automations_kind_check
  check (kind in ('lead_sem_agendamento', 'confirmacao', 'lembrete', 'falta', 'falta_deteccao', 'reativacao', 'aniversario', 'nps', 'encerramento', 'personalizada', 'email_marketing', 'cobranca_evo'));

-- Só existe como máquina de sistema, sem passos.
alter table public.automations add constraint automations_cobranca_evo_check
  check (kind <> 'cobranca_evo' or (managed and steps = '[]'::jsonb and survey_id is null and stop_when is null and cooldown_days is null));

-- 2) Desde quando a máquina está ligada ---------------------------------------------------------------------------------------------------
alter table public.evo_connectors add column charge_since date;

-- 3) A máquina nasce com o conector (e para os conectores que já existem), desligada ------------------------------------------------------
create or replace function public.evo_connectors_cobranca_machine()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, managed) values (new.client_id, 'cobranca_evo', 'Cobrança recusada (EVO)', false, true)
    on conflict do nothing;
  return new;
end $$;
create trigger evo_connectors_cobranca_machine after insert on public.evo_connectors
  for each row execute function public.evo_connectors_cobranca_machine();
revoke execute on function public.evo_connectors_cobranca_machine() from public, anon, authenticated;

insert into public.automations (client_id, kind, name, active, managed)
select distinct e.client_id, 'cobranca_evo', 'Cobrança recusada (EVO)', false, true from public.evo_connectors e
where not exists (select 1 from public.automations a where a.client_id = e.client_id and a.kind = 'cobranca_evo' and a.managed);

-- 4) Ligar a máquina marca o dia em todos os conectores EVO da empresa ------------------------------------------------------------------
create or replace function public.automations_cobranca_evo_on()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'cobranca_evo' and new.active and not old.active then
    update evo_connectors e set charge_since = (now() at time zone coalesce(c.timezone, 'America/Sao_Paulo'))::date
      from clients c where c.id = e.client_id and e.client_id = new.client_id;
  end if;
  return new;
end $$;
create trigger automations_cobranca_evo_on after update of active on public.automations
  for each row execute function public.automations_cobranca_evo_on();
revoke execute on function public.automations_cobranca_evo_on() from public, anon, authenticated;
