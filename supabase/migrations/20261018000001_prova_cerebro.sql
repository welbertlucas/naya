-- Etapa 5C: Prova do Cérebro. Cada rodada guarda IA usada, nota e as respostas (para comparar provedores e modelos).
-- Gravada só pelo servidor (depois de conferir a permissão "cerebro"); a empresa toda pode ver.
create table public.brain_exams (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  provider text not null,
  model text not null,
  segment text not null,
  total int not null,
  ok int not null,
  gaps int not null,
  errors int not null,
  score int not null check (score between 0 and 100),
  results jsonb not null default '[]',
  cost_micros bigint not null default 0,
  run_by uuid references auth.users (id) on delete set null,
  run_by_name text,
  created_at timestamptz not null default now()
);
create index brain_exams_client_idx on public.brain_exams (client_id, created_at desc);
alter table public.brain_exams enable row level security;
create policy "ver" on public.brain_exams for select using (public.can_access(client_id));
