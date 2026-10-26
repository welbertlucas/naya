-- Rollback da fatia 1 do gatilho por webhook: remove os avisos e as integrações (e, com elas, as policies, índices e restrições). Apaga os avisos registrados e as integrações cadastradas:
-- antes de aplicar em produção, exportar o que importar. As chaves de assinatura (public.secrets, owner_kind = 'integration') NÃO são apagadas pela tabela: remover à mão se houver.
-- (A restrição única contacts_tenant_key já existia antes desta migration e não é tocada.) Nada mais foi alterado pela migration.
drop table public.integration_events;
drop table public.integration_endpoints;
delete from public.secrets where owner_kind = 'integration';
