-- Rollback da parte 2a do disparo para inadimplentes: remove a função, os itens, as listas e o texto da cobrança (e, com as tabelas, as policies, índices e restrições).
-- Apaga as listas e o texto cadastrado: antes de aplicar em produção, exportar o que importar. Os avisos 'cobranca.paga' já registrados também são APAGADOS, porque o tipo volta
-- a não ser aceito (contar antes: select count(*) from integration_events where event_type = 'cobranca.paga').
-- add_tenant_keys() criou, em tabela que já existia, só a restrição integration_events_tenant_key (alvo da ligação item → aviso): é removida aqui. contacts_tenant_key já existia.
drop function public.cobranca_aplicar_aviso(uuid);
drop table public.dispatch_items;
drop table public.dispatch_lists;
drop table public.integration_message_texts;
delete from public.integration_events where event_type = 'cobranca.paga';
alter table public.integration_events drop constraint integration_events_event_type_check;
alter table public.integration_events add constraint integration_events_event_type_check
  check (event_type in ('cobranca.falhou', 'checkout.abandonado', 'aviso.personalizado'));
alter table public.integration_events drop constraint integration_events_tenant_key;
