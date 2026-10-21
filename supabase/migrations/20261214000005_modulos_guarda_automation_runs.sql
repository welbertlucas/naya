-- Módulos por empresa, passo 4 (banco): com a Agenda desligada (enforcement = on), nenhuma tarefa nova que dependa da Agenda entra na fila.
--
-- Ponto único: gatilho BEFORE INSERT em automation_runs. Todos os produtores (gatilhos de appointments e de conversations, as máquinas
-- personalizadas, o follow-up e o cron de aniversários) inserem aqui, então um gatilho cobre todos, inclusive produtores futuros.
-- A tarefa NÃO é descartada: entra como 'cancelado' com reason = 'modulo_desligado'. Assim fica visível o que deixou de rodar e a chave
-- única da tarefa é mantida, o que permite reabri-la na reativação do módulo (reconciliação, passo 7) sem criar duplicatas.
--
-- Depende da Agenda: tarefa ligada a um agendamento (appointment_id), as máquinas de sistema confirmacao, lembrete, falta, falta_deteccao
-- e lead_sem_agendamento (o follow-up "sem agendamento"), e as máquinas personalizadas com gatilho de agendamento.
-- NÃO depende: encerramento automático, NPS nascido de conversa encerrada, aniversário, e-mail marketing.
-- Em 'shadow' nada é cancelado: o bloqueio hipotético é registrado em client_module_events (module_gate, no máximo 1 por hora e contexto).
-- Tarefas que já estavam na fila quando o módulo foi desligado não são tocadas aqui; o worker as cancela ao processá-las.

create or replace function public.automation_runs_module_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s text;
  k text;
  ev text;
  needs boolean;
begin
  s := public.module_state(new.client_id, 'agenda');
  if s = 'allowed' then return new; end if; -- 'off' (e módulo ligado): caminho barato, uma consulta só

  select a.kind, a.trigger_event into k, ev from automations a where a.id = new.automation_id;
  -- coalesce: gatilho nulo (máquinas de sistema) faria "ev in (...)" valer NULL, e NOT NULL não entra no IF (a tarefa seria cancelada por engano).
  needs := coalesce(
    new.appointment_id is not null
    or k in ('confirmacao', 'lembrete', 'falta', 'falta_deteccao', 'lead_sem_agendamento')
    or ev in ('agendamento_criado', 'compareceu', 'faltou', 'cancelou'),
    false);
  if not needs then return new; end if;

  perform public.module_gate(new.client_id, 'agenda', 'trigger:automation_runs'); -- registra o bloqueio hipotético em 'shadow'
  if s = 'blocked' then
    new.status := 'cancelado';
    new.reason := 'modulo_desligado';
  end if;
  return new;
end;
$$;

drop trigger if exists automation_runs_module_guard on public.automation_runs;
create trigger automation_runs_module_guard before insert on public.automation_runs
  for each row execute function public.automation_runs_module_guard();

revoke execute on function public.automation_runs_module_guard() from public, anon, authenticated;
grant execute on function public.automation_runs_module_guard() to service_role;
