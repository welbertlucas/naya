-- Logo do cabeçalho do e-mail de marketing: a empresa escolhe a versão para fundo claro ou para fundo escuro.
-- Fica em client_email_settings (RLS já isola por empresa). 'escuro' = cabeçalho na cor da marca (como era antes).
alter table public.client_email_settings
  add column logo_tone text not null default 'escuro' check (logo_tone in ('claro', 'escuro'));
