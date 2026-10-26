-- Pacote B, fatia 3 (docs/DESENHO_PACOTE_B_DADOS_VIVOS.md, 4.2): os dias da semana e os horários de cada modalidade (a grade de aulas coletivas), que a Naya usa para responder
-- "que dias e horas tem spinning?". Cada aula é uma linha ligada a uma modalidade da empresa (company_modalities). Quem edita: quem tem a permissão catalogo (o dono entra por ser dono),
-- como nas modalidades e em offerings. Quem lê: quem acessa a empresa e a equipe Naya. Sem acesso para anon. Policies no formato barato do projeto.
-- A tela e a Naya toleram a ausência destas tabelas (migration ainda não aplicada): sem elas, tudo como antes.
--
-- Também guarda a data em que a empresa CONFIRMOU que a grade está atualizada (a Naya avisa "confirme na recepção" quando passa de 30 dias).
-- Rollback: supabase/rollbacks/20261214000017_grade_de_aulas.down.sql

create table public.class_sessions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  modality_id uuid not null references public.company_modalities (id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = domingo, como business_hours
  start_time time not null,
  end_time time not null,
  instructor text check (instructor is null or char_length(instructor) <= 80),
  note text check (note is null or char_length(note) <= 200),
  active boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint class_sessions_horario check (end_time > start_time)
);

-- Mesma modalidade no mesmo dia e horário de início, uma vez só.
create unique index class_sessions_unica_idx on public.class_sessions (modality_id, weekday, start_time);
create index class_sessions_client_idx on public.class_sessions (client_id, weekday, start_time);

create table public.class_schedule_confirmations (
  client_id uuid primary key references public.clients (id) on delete cascade,
  confirmed_at timestamptz not null default now(),
  confirmed_by uuid references auth.users (id) on delete set null
);

alter table public.class_sessions enable row level security;
alter table public.class_schedule_confirmations enable row level security;

create policy "ver" on public.class_sessions for select to authenticated
  using ((select is_staff()) or client_id = any (array(select access_clients())));
create policy "alterar" on public.class_sessions for all to authenticated
  using ((select is_staff()) or client_id = any (array(select perm_clients('catalogo'))))
  with check ((select is_staff()) or client_id = any (array(select perm_clients('catalogo'))));

create policy "ver" on public.class_schedule_confirmations for select to authenticated
  using ((select is_staff()) or client_id = any (array(select access_clients())));
create policy "alterar" on public.class_schedule_confirmations for all to authenticated
  using ((select is_staff()) or client_id = any (array(select perm_clients('catalogo'))))
  with check ((select is_staff()) or client_id = any (array(select perm_clients('catalogo'))));

-- Convenção do projeto (20260927000001_base.sql): toda ligação entre tabelas da empresa também confere o client_id, para uma empresa nunca apontar para dados de outra.
-- Cria `company_modalities_tenant_key` (unique client_id, id) na tabela de modalidades e a ligação `class_sessions_modality_id_fkey_tenant` aqui. O teste de isolamento exige.
select public.add_tenant_keys();
