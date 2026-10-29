-- Rollback da máquina "Ativos sem passagem": remove os gatilhos, as máquinas ativos_sem_passagem (e as execuções delas, por cascata), a coluna absence_since e volta a lista de tipos
-- à que a migration 20261214000021 deixou. As conversas e as mensagens que a máquina já tenha criado ou enviado NÃO são apagadas (são histórico do atendimento).
-- A máquina de sistema não pode ser apagada com a empresa existindo (automations_protect_managed): o gatilho fica desligado só durante o delete.
drop trigger if exists automations_ativos_sem_passagem_on on public.automations;
drop function if exists public.automations_ativos_sem_passagem_on();
drop trigger if exists evo_connectors_ausencia_machine on public.evo_connectors;
drop function if exists public.evo_connectors_ausencia_machine();
alter table public.automations disable trigger automations_protect_managed;
delete from public.automations where kind = 'ativos_sem_passagem';
alter table public.automations enable trigger automations_protect_managed;
alter table public.automations drop constraint automations_ativos_sem_passagem_check;
alter table public.automations drop constraint automations_kind_check;
alter table public.automations add constraint automations_kind_check
  check (kind in ('lead_sem_agendamento', 'confirmacao', 'lembrete', 'falta', 'falta_deteccao', 'reativacao', 'aniversario', 'nps', 'encerramento', 'personalizada', 'email_marketing', 'cobranca_evo'));
alter table public.evo_connectors drop column absence_since;
