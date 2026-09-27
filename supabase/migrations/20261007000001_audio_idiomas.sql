-- Áudio gravado pela equipe nas conversas (pasta privada conversas/<empresa>/<conversa>/...) e idiomas da Naya.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('conversas', 'conversas', false, 10485760, array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/wav'])
on conflict (id) do nothing;
create policy "conversas: ouvir" on storage.objects for select to authenticated
  using (bucket_id = 'conversas' and public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'conversas'));
create policy "conversas: enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'conversas' and public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'conversas'));

-- Idiomas que a Naya atende além do português.
alter table public.ai_settings
  add column if not exists languages text[] not null default '{pt}' check (languages <@ array['pt', 'en', 'es']::text[] and 'pt' = any (languages));
