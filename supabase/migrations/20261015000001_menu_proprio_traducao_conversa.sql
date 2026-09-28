-- Opções próprias do menu com números: a empresa cria a opção e o texto que a Naya responde.
create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 60),
  answer text not null check (length(trim(answer)) between 1 and 2000),
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index menu_items_client_idx on public.menu_items (client_id, sort);
alter table public.menu_items enable row level security;
create policy "ver" on public.menu_items for select using (public.can_access(client_id));
create policy "alterar" on public.menu_items for all
  using (public.has_perm(client_id, 'configuracoes')) with check (public.has_perm(client_id, 'configuracoes'));

-- Conversa em outro idioma: a versão em português de cada mensagem (para a equipe entender e responder).
alter table public.messages add column if not exists translation text;
