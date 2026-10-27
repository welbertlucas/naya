-- Rollback da máquina "Cobrança recusada (EVO)": remove os gatilhos, as máquinas cobranca_evo, a coluna charge_since e volta a lista de tipos.
-- Os contatos criados a partir do espelho (H3) NÃO são apagados: já podem ter conversas. Sem a máquina, o conector da E-b volta a pôr toda dívida na lista.
-- A máquina de sistema não pode ser apagada com a empresa existindo (automations_protect_managed): o gatilho fica desligado só durante o delete.
drop trigger if exists automations_cobranca_evo_on on public.automations;
drop function if exists public.automations_cobranca_evo_on();
drop trigger if exists evo_connectors_cobranca_machine on public.evo_connectors;
drop function if exists public.evo_connectors_cobranca_machine();
alter table public.automations disable trigger automations_protect_managed;
delete from public.automations where kind = 'cobranca_evo';
alter table public.automations enable trigger automations_protect_managed;
alter table public.automations drop constraint automations_cobranca_evo_check;
alter table public.automations drop constraint automations_kind_check;
alter table public.automations add constraint automations_kind_check
  check (kind in ('lead_sem_agendamento', 'confirmacao', 'lembrete', 'falta', 'falta_deteccao', 'reativacao', 'aniversario', 'nps', 'encerramento', 'personalizada', 'email_marketing'));
alter table public.evo_connectors drop column charge_since;
