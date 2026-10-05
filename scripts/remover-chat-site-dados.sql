-- Apaga os dados do canal "chat do site" (kind = 'site'), em todas as empresas. Rode ANTES da migração 20261205000002_remove_chat_site.sql.
-- Uso: node scripts/sql.mjs --file scripts/remover-chat-site-dados.sql
-- PRÉVIA (só leitura; rode antes e confira):
--   node scripts/sql.mjs "select (select count(*) from channels where kind='site') as canais, (select count(*) from conversations c join channels h on h.id=c.channel_id where h.kind='site') as conversas, (select count(*) from messages m join channels h on h.id=m.channel_id where h.kind='site') as mensagens, (select count(*) from contact_identities where channel_kind='site') as identidades"
-- O que NÃO apaga: os contatos em si (podem ter nome, telefone e e-mail de pessoas reais captadas pelo chat) e os áudios guardados no
-- Storage (bucket "conversas", pasta <empresa>/<conversa>/): apague pelo painel do Supabase, se houver.
begin;
delete from brain_pending where conversation_id in (select c.id from conversations c join channels h on h.id = c.channel_id where h.kind = 'site');
delete from contact_identities where channel_kind = 'site';
delete from channels where kind = 'site'; -- cascata: conversas, mensagens, notas e execuções ligadas a elas
commit;
select (select count(*) from channels where kind = 'site') as canais_restantes, (select count(*) from contact_identities where channel_kind = 'site') as identidades_restantes;
