-- Kit da marca de cada empresa (mesma estrutura do Motriz): logo, cores, fontes, fotos e contatos. Usado nas
-- artes de campanha, no pôster das pesquisas, nos relatórios/apresentações e nas páginas públicas (agendar,
-- indicação, pesquisa). Sem kit, vale o padrão Naya.ia, com nome e telefone vindos de "clients".

create table public.brand_kits (
  client_id uuid primary key references public.clients (id) on delete cascade,
  display_name text,                  -- nome como aparece nas artes
  slogan text,
  logo_path text,                     -- logo principal (fundo claro)
  logo_light_path text,               -- versão para fundo escuro (opcional)
  colors jsonb not null default '{}', -- { primary, secondary, accent, dark, light }
  font_heading text,
  font_body text,
  photos text[] not null default '{}',
  instagram text,
  site text,
  whatsapp text,
  updated_by_name text,
  updated_at timestamptz not null default now()
);
alter table public.brand_kits enable row level security;
create policy "kit da marca: ver" on public.brand_kits for select using (public.can_access(client_id));
create policy "kit da marca: editar" on public.brand_kits for all using (public.has_perm(client_id, 'configuracoes')) with check (public.has_perm(client_id, 'configuracoes'));

-- Arquivos da marca: leitura pública (aparecem nas artes e nas páginas públicas), gravação só de quem tem
-- "configuracoes". Pasta marca/<empresa>/... Sem SVG (pode carregar script): PNG, JPG e WEBP bastam.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('marca', 'marca', true, 8388608, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create policy "marca: enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'marca' and public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'configuracoes'));
create policy "marca: trocar" on storage.objects for update to authenticated
  using (bucket_id = 'marca' and public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'configuracoes'));
create policy "marca: apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'marca' and public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'configuracoes'));
