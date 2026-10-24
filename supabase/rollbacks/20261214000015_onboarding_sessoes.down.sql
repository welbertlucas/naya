-- Rollback da fatia 2 do Onboarding Inteligente: remove a tabela de sessões (e, com ela, as policies, índices e restrições). Apaga as sessões gravadas: antes de
-- aplicar em produção, exportar o que importar. Nada mais foi alterado pela migration.
drop table public.onboarding_sessions;
