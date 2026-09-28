-- Imagens nos modelos de mensagem do Radar e nas respostas rápidas.
-- Pasta pública (o WhatsApp precisa baixar a imagem pelo link), organizada por empresa: midias/<empresa>/<arquivo>.
-- Enviar e apagar: quem cuida do Radar ou das configurações da empresa.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('midias', 'midias', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
create policy "midias: enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'midias' and (public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'radar')
    or public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'configuracoes')));
create policy "midias: apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'midias' and (public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'radar')
    or public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'configuracoes')));

alter table public.message_templates add column if not exists image_url text;
alter table public.quick_replies add column if not exists image_url text;
