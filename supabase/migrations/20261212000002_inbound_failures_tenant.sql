-- F10: trava de empresa na ligação de inbound_failures com channels.
-- A migração 20261212000001 criou a tabela depois do add_tenant_keys() da base, então inbound_failures.channel_id
-- referenciava channels(id) sem conferir o client_id: o banco aceitaria uma falha da empresa A apontando para um canal da B.
-- add_tenant_keys() (base.sql) é idempotente: só cria o que falta (aqui, inbound_failures_channel_id_fkey_tenant e, se ainda
-- não existir, a chave única (client_id, id) de channels). Não altera nem apaga dados.
select public.add_tenant_keys();
