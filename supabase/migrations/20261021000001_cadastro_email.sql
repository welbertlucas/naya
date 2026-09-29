-- Cadastro do cliente, parte F: e-mail para mail marketing. Diferente do nome e do telefone, o e-mail nunca trava
-- o atendimento a menos que a empresa marque como obrigatório.
alter table public.client_settings
  add column if not exists lead_email_enabled boolean not null default true,
  add column if not exists lead_email_required boolean not null default false;
