-- F44 (ensaio): novo tipo de canal "whatsapp_gateway" = WhatsApp pela conexão NÃO oficial (gateway Evolution API,
-- uma instância por empresa, pareada por QR). O canal oficial da Meta ("whatsapp") continua existindo e não muda.
-- Só amplia o CHECK de channels.kind; nenhuma tabela nova, nenhum dado alterado.
--
-- REVERSÃO (rodar nesta ordem; primeiro reverter o código, depois este SQL):
--   -- 1) apaga os canais deste tipo (em cascata: conversas e mensagens deles). Se não quiser perder o histórico, não reverta.
--   delete from public.channels where kind = 'whatsapp_gateway';
--   -- 2) volta o CHECK anterior (definição vigente antes desta migração: 20260930000002_empresa_canais_cerebro.sql)
--   alter table public.channels drop constraint channels_kind_check;
--   alter table public.channels add constraint channels_kind_check
--     check (kind in ('whatsapp', 'instagram', 'messenger', 'site', 'telegram', 'discord', 'google_chat', 'clickup', 'simulado'));

alter table public.channels drop constraint channels_kind_check;
alter table public.channels add constraint channels_kind_check
  check (kind in ('whatsapp', 'whatsapp_gateway', 'instagram', 'messenger', 'site', 'telegram', 'discord', 'google_chat', 'clickup', 'simulado'));
