-- Meus modelos de arte: a empresa salva uma arte pronta como modelo e marca quais campos mudam a cada uso
-- (título, preço, chamada…). Para usar, basta preencher só esses campos: nasce uma arte nova no editor.
-- Sem imagem guardada à parte: o modelo é o mesmo conteúdo da arte (jsonb) + a lista de campos variáveis.
create table public.art_templates (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  template text not null default 'foto',
  content jsonb not null default '{}',
  variables text[] not null default '{}',
  placements text[] not null default '{}',
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index art_templates_client_idx on public.art_templates (client_id, created_at desc);

alter table public.art_templates enable row level security;
-- Forma barata (avaliada uma vez por consulta), como as demais tabelas: ver 20261119000001_rls_barata_lote3.sql.
create policy "ver" on public.art_templates for select
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('campanhas'::text))));
create policy "alterar" on public.art_templates for all
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('campanhas'::text))))
  with check ((select public.is_staff()) or client_id = any (array(select public.perm_clients('campanhas'::text))));
