-- Mensagem personalizada do pedido de e-mail (Configurações → Conversas → Respostas automáticas).
-- Nula = vale o texto padrão que está no código (EMAIL_REQUEST_DEFAULT_TEXT); a empresa só grava quando personaliza.
-- O atendimento tolera a coluna ausente (consulta separada): sem esta migration, vale sempre o padrão.
alter table public.client_settings add column if not exists lead_email_message text;
alter table public.client_settings drop constraint if exists client_settings_lead_email_message_len;
alter table public.client_settings add constraint client_settings_lead_email_message_len check (lead_email_message is null or char_length(lead_email_message) between 1 and 600);
