-- Rollback da fatia 3 do Pacote B: remove a grade de aulas e a data de confirmação (e, com elas, as policies, índices e restrições). Apaga os horários cadastrados:
-- antes de aplicar em produção, exportar o que importar. Nada mais foi alterado pela migration. Depois do rollback a Naya volta a responder como antes.
drop table public.class_sessions;
drop table public.class_schedule_confirmations;
alter table public.company_modalities drop constraint if exists company_modalities_tenant_key;
