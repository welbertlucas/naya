-- Várias IAs por empresa: uma chave por provedor (tabela secrets), a IA principal (chat_provider),
-- o plano B na ordem de fallback e o modelo escolhido para cada provedor.
alter table public.ai_settings
  add column if not exists provider_models jsonb not null default '{}'::jsonb;

update public.ai_settings
set provider_models = jsonb_build_object(chat_provider, chat_model)
where chat_model is not null and chat_provider <> 'sistema' and provider_models = '{}'::jsonb;

alter table public.ai_settings
  drop constraint if exists ai_settings_fallback_check,
  add constraint ai_settings_fallback_check check (fallback <@ array['anthropic', 'openai', 'google']::text[]);
