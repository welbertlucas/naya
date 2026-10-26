-- Pacote B, fatia 2 (docs/DESENHO_PACOTE_B_DADOS_VIVOS.md, 4.4): as modalidades que cada empresa oferece, com o texto que a Naya usa para descrevê-las.
-- Nasce de um banco fixo de sugestões (src/lib/modalities.ts, `bank_key`), mas cada empresa pode EDITAR qualquer campo do texto e CRIAR modalidades próprias (`bank_key` nulo).
-- Tabela própria, e não o catálogo (offerings): modalidade não tem preço, e no catálogo apareceria como "preço sob consulta", o que engana.
--
-- Quem lê: a equipe Naya e quem acessa a empresa (a Naya usa o texto para responder). Quem escreve: a equipe Naya e quem tem a permissão catalogo (o dono entra por ser dono),
-- a mesma regra de offerings e professionals. Policies no formato barato do projeto (uma vez por consulta, não por linha). Sem acesso para anon.
-- A tela tolera a ausência desta tabela (migration ainda não aplicada): sem ela, a Naya responde como antes.
--
-- Rollback: supabase/rollbacks/20261214000016_modalidades_da_empresa.down.sql

create table public.company_modalities (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  bank_key text check (bank_key is null or bank_key ~ '^[a-z][a-z0-9_]*$'),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  what_is text check (what_is is null or char_length(what_is) <= 600),
  purpose text check (purpose is null or char_length(purpose) <= 600),
  benefits text check (benefits is null or char_length(benefits) <= 600),
  care_note text check (care_note is null or char_length(care_note) <= 600),
  audience text check (audience is null or char_length(audience) <= 200),
  active boolean not null default true,
  sort int not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Um nome por empresa (sem diferenciar maiúsculas) e uma sugestão do banco no máximo uma vez por empresa.
create unique index company_modalities_nome_idx on public.company_modalities (client_id, lower(btrim(name)));
create unique index company_modalities_banco_idx on public.company_modalities (client_id, bank_key) where bank_key is not null;
create index company_modalities_client_idx on public.company_modalities (client_id, sort, name);

alter table public.company_modalities enable row level security;

create policy "ver" on public.company_modalities for select to authenticated
  using ((select is_staff()) or client_id = any (array(select access_clients())));
create policy "alterar" on public.company_modalities for all to authenticated
  using ((select is_staff()) or client_id = any (array(select perm_clients('catalogo'))))
  with check ((select is_staff()) or client_id = any (array(select perm_clients('catalogo'))));
