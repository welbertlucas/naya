-- Remoção do canal "chat do site" (decisão do dono, 05/10/2026): o tipo "site" deixa de existir em channels.kind.
-- PRÉ-REQUISITO: não pode haver nenhum canal com kind = 'site'. Rode antes scripts/remover-chat-site-dados.sql; se ainda
-- existir algum, o ADD CONSTRAINT abaixo falha com "check constraint ... is violated by some row" e NADA muda (a migração é atômica).
-- A lista mantém 'whatsapp_gateway' (migração 20261205000001, do ensaio F44): se ela já estiver aplicada, esta não revoga o valor;
-- se ainda não estiver, o valor extra é inofensivo (nenhum adaptador o usa sem aquela migração e o código dela).
-- Não mexe em contacts.source ('site' continua valendo: é a origem "agendamento online") nem em brain_documents.kind ('site' = importar um site).
--
-- REVERSÃO (primeiro reverter o código; depois este SQL; os dados apagados NÃO voltam):
--   alter table public.channels drop constraint channels_kind_check;
--   alter table public.channels add constraint channels_kind_check
--     check (kind in ('whatsapp', 'whatsapp_gateway', 'instagram', 'messenger', 'site', 'telegram', 'discord', 'google_chat', 'clickup', 'simulado'));

alter table public.channels drop constraint channels_kind_check;
alter table public.channels add constraint channels_kind_check
  check (kind in ('whatsapp', 'whatsapp_gateway', 'instagram', 'messenger', 'telegram', 'discord', 'google_chat', 'clickup', 'simulado'));
