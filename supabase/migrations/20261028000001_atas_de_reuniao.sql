-- Atas de reunião: registro independente dos relatórios. Pode ser editada depois de criada, sempre com
-- registro de quem editou e quando (mesmo padrão de created_by/updated_by dos relatórios).
create table public.meeting_minutes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  title text not null,
  content text not null,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_by_name text,
  updated_at timestamptz
);
create index meeting_minutes_client_idx on public.meeting_minutes (client_id, created_at desc);
alter table public.meeting_minutes enable row level security;
create policy "ver" on public.meeting_minutes for select using (public.has_perm(client_id, 'relatorios'));
create policy "gerar" on public.meeting_minutes for insert with check (public.has_perm(client_id, 'relatorios'));
create policy "editar" on public.meeting_minutes for update using (public.has_perm(client_id, 'relatorios')) with check (public.has_perm(client_id, 'relatorios'));
create policy "excluir" on public.meeting_minutes for delete using (public.has_perm(client_id, 'equipe') or (created_by = auth.uid() and public.has_perm(client_id, 'relatorios')));
