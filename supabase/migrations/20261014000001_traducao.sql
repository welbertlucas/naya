-- Tradução sem IA (Microsoft Translator): a Naya traduz a pergunta para o português, responde pelo Cérebro
-- e traduz a resposta de volta. Uma chave da Naya para todas as empresas; cada tradução fica registrada
-- (caracteres) para respeitar o teto mensal da cota grátis.
create table public.translation_usage (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  conversation_id uuid,
  chars int not null check (chars >= 0),
  from_lang text,
  to_lang text not null,
  ok boolean not null default true,
  created_at timestamptz not null default now()
);
create index translation_usage_time_idx on public.translation_usage (created_at desc);
create index translation_usage_client_idx on public.translation_usage (client_id, created_at desc);
alter table public.translation_usage enable row level security;
create policy "ver" on public.translation_usage for select using (public.has_perm(client_id, 'configuracoes'));

-- "outros": outros idiomas além de inglês e espanhol, com tradução automática.
alter table public.ai_settings drop constraint ai_settings_languages_check;
alter table public.ai_settings add constraint ai_settings_languages_check
  check (languages <@ array['pt', 'en', 'es', 'outros']::text[] and 'pt' = any (languages));
