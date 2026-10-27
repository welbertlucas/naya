-- Rollback do conector EVO (parte E-b): remove o espelho, os conectores, as integrações do tipo evo (com os avisos delas e os segredos DNS/token) e a coluna kind.
-- APAGA os avisos que vieram do EVO (e, pela parte 2a, os itens da lista que apontam para eles ficam sem aviso). Antes de aplicar em produção, contar:
--   select count(*) from integration_events e join integration_endpoints p on p.id = e.endpoint_id where p.kind = 'evo';
-- Os contatos criados pelo conector (origem importado, etiqueta EVO) NÃO são apagados: já podem ter conversas.
-- add_tenant_keys() não criou restrição em tabela que já existia (integration_endpoints_tenant_key e contacts_tenant_key já existiam).
drop table public.evo_members;
drop table public.evo_connectors;
delete from public.secrets s using public.integration_endpoints p where s.owner_kind = 'integration' and s.owner_id = p.id and p.kind = 'evo';
delete from public.integration_endpoints where kind = 'evo';
alter table public.integration_endpoints drop column kind;
