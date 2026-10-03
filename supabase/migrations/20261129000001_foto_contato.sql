-- Foto de perfil do cliente nas conversas (Telegram agora; Instagram/Messenger quando conectarem). A Naya baixa a foto do canal
-- uma vez e guarda no storage: o link do canal expira e não pode ser usado direto. Pasta privada fotos-contatos/<empresa>/<contato>.jpg;
-- a equipe vê com link temporário, só quem tem a permissão "conversas" da empresa (mesma regra do áudio das conversas).
-- photo_checked_at: última vez que a Naya foi ver se há foto (mesmo sem foto), para não perguntar ao canal a cada mensagem.
alter table public.contacts
  add column if not exists photo_path text,
  add column if not exists photo_checked_at timestamptz;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos-contatos', 'fotos-contatos', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;
create policy "fotos-contatos: ver" on storage.objects for select to authenticated
  using (bucket_id = 'fotos-contatos' and public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'conversas'));
-- Sem política de insert/update/delete: só o servidor (service role) grava.
