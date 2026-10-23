-- Módulos por empresa, M2 (banco): o gatilho de indicações respeita o estado da Agenda.
--
-- Hoje referrals_on_appointment (SECURITY DEFINER, AFTER INSERT OR UPDATE OF status em appointments) move a indicação (agendou, compareceu) e cria a
-- recompensa de quem indicou SEM consultar o módulo. Com o M1 a escrita direta por sessão de usuário já é recusada com a Agenda desligada em on, mas a
-- escrita do servidor (service_role) e de qualquer caminho privilegiado ainda chega aqui.
--
-- Semântica (mesma do gatilho da fila, automation_runs_module_guard): off e Agenda ligada: nada muda. shadow: nada muda e registra o bloqueio hipotético
-- (module_gate, no máximo 1 por hora por empresa e contexto 'trigger:referrals_on_appointment'). on com a Agenda desligada ou vencida: IGNORA, sem erro;
-- a indicação e a recompensa não se movem. Não bloqueia (não levanta exceção): isso interromperia a escrita do agendamento, que pode ser legítima, e nada de
-- exclusão ou cascata passa por aqui (o gatilho só dispara em INSERT e em UPDATE OF status).
-- Não retroage: se a Agenda for religada, uma mudança de status posterior volta a mover a indicação; o que foi ignorado antes não é refeito.
--
-- appointments_track (histórico do agendamento) NÃO é alterado de propósito: é trilha de auditoria de uma escrita que de fato aconteceu; deixar de registrá-la
-- criaria alteração sem rastro.
--
-- CREATE OR REPLACE mantém o gatilho e os privilégios existentes (só service_role executa; o gatilho não precisa de EXECUTE para disparar).
-- Rollback: recriar a função com o texto original de 20261001000001_campanhas.sql (testado em tests/integration/modulos-agenda-gatilho-indicacoes.test.ts).

create or replace function public.referrals_on_appointment()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s text;
  r referrals%rowtype;
  p referral_programs%rowtype;
  ref referrers%rowtype;
  given int;
begin
  -- Agenda como módulo comercial (M2): com a Agenda desligada ou vencida em enforcement = on, a escrita em appointments NÃO move a indicação nem gera
  -- recompensa. Não levanta erro: a escrita do agendamento (que pode ser legítima, do servidor) segue. Em shadow só registra o bloqueio hipotético.
  s := public.module_state(new.client_id, 'agenda');
  if s <> 'allowed' then
    perform public.module_gate(new.client_id, 'agenda', 'trigger:referrals_on_appointment'); -- registra em 'shadow' (no máximo 1 por hora e contexto)
    if s = 'blocked' then return new; end if;
  end if;
  select * into r from referrals where referred_contact_id = new.contact_id and client_id = new.client_id and status <> 'invalida';
  if r.id is null or new.created_at < r.created_at - interval '1 day' then return new; end if;
  select * into p from referral_programs where id = r.program_id;
  if new.status <> 'cancelado' and r.status = 'lead' then
    update referrals set status = 'agendou', scheduled_at = coalesce(scheduled_at, now()) where id = r.id;
    r.status := 'agendou';
  end if;
  if new.status = 'compareceu' and r.status in ('lead', 'agendou') then
    update referrals set status = 'compareceu', converted_at = coalesce(converted_at, now()), scheduled_at = coalesce(scheduled_at, now()) where id = r.id;
    r.status := 'compareceu';
  end if;
  if p.active and ((p.trigger = 'agendou' and r.status in ('agendou', 'compareceu')) or (p.trigger = 'compareceu' and r.status = 'compareceu'))
     and not exists (select 1 from referral_rewards where referral_id = r.id and beneficiary = 'indicador') then
    select * into ref from referrers where id = r.referrer_id;
    select count(*) into given from referral_rewards w join referrals x on x.id = w.referral_id
      where x.referrer_id = ref.id and w.beneficiary = 'indicador' and w.status <> 'cancelado';
    if p.max_rewards is null or given < p.max_rewards then
      insert into referral_rewards (client_id, referral_id, beneficiary, contact_id, description, value, expires_on)
      values (r.client_id, r.id, 'indicador', ref.contact_id,
        public.referral_reward_text(p.reward_type, p.reward_value, p.reward_offering_id, p.reward_description),
        case when p.reward_type in ('desconto_valor', 'credito', 'pontos') then p.reward_value end,
        case when p.reward_valid_days is not null then (now() at time zone 'America/Sao_Paulo')::date + p.reward_valid_days end);
    end if;
  end if;
  return new;
end $$;
