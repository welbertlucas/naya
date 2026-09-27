-- Chat da equipe: conversa só entre colaboradores (o cliente nunca participa nem vê).
-- Um grupo "Geral" com todos, um grupo por setor (criado sozinho) e grupos criados pelo dono.
-- Grupo de setor: só quem é do setor, o dono/gerente (permissão "equipe") e a equipe Naya.

create table public.team_rooms (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  department_id uuid references public.departments (id) on delete cascade, -- vazio = todos
  is_general boolean not null default false,
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (client_id, name)
);
create table public.team_messages (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  room_id uuid not null references public.team_rooms (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  author_name text,
  body text not null check (length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index team_messages_room_idx on public.team_messages (room_id, created_at desc);
create table public.team_reads (
  client_id uuid not null references public.clients (id) on delete cascade,
  room_id uuid not null references public.team_rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

-- Quem vê um grupo.
create or replace function public.can_see_room(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from team_rooms r where r.id = target and public.can_access(r.client_id)
      and (r.department_id is null or public.has_perm(r.client_id, 'equipe')
        or exists (select 1 from members m where m.client_id = r.client_id and m.user_id = auth.uid() and m.department_id = r.department_id))
  );
$$;

-- Autor da mensagem sempre é quem está logado (ninguém escreve em nome de outro).
create or replace function public.team_messages_author()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    new.user_id := auth.uid();
    new.author_name := coalesce(public.my_name(new.client_id), 'Equipe');
  end if;
  new.created_at := now();
  return new;
end $$;
create trigger team_messages_author before insert on public.team_messages for each row execute function public.team_messages_author();

-- Grupo Geral para toda empresa e um grupo para cada setor novo.
create or replace function public.team_rooms_general()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into team_rooms (client_id, name, is_general) values (new.id, 'Geral', true) on conflict do nothing;
  return new;
end $$;
create trigger clients_team_general after insert on public.clients for each row execute function public.team_rooms_general();
create or replace function public.team_rooms_department()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into team_rooms (client_id, name, department_id) values (new.client_id, left(new.name, 60), new.id) on conflict (client_id, name) do nothing;
  return new;
end $$;
create trigger departments_team_room after insert on public.departments for each row execute function public.team_rooms_department();
insert into public.team_rooms (client_id, name, is_general) select id, 'Geral', true from public.clients on conflict do nothing;
insert into public.team_rooms (client_id, name, department_id) select client_id, left(name, 60), id from public.departments on conflict (client_id, name) do nothing;

-- Mensagens não lidas de cada grupo, para quem está logado.
create or replace function public.team_unread(target uuid)
returns table (room_id uuid, unread bigint) language sql stable set search_path = public as $$
  select r.id, (select count(*) from team_messages m where m.room_id = r.id and m.user_id is distinct from auth.uid()
    and m.created_at > coalesce((select last_read_at from team_reads tr where tr.room_id = r.id and tr.user_id = auth.uid()), '-infinity'))
  from team_rooms r where r.client_id = target and public.can_see_room(r.id);
$$;

alter table public.team_rooms enable row level security;
alter table public.team_messages enable row level security;
alter table public.team_reads enable row level security;
create policy "ver" on public.team_rooms for select using (public.can_see_room(id));
create policy "criar" on public.team_rooms for insert with check (public.has_perm(client_id, 'equipe') and not is_general);
create policy "alterar" on public.team_rooms for update using (public.has_perm(client_id, 'equipe')) with check (public.has_perm(client_id, 'equipe'));
create policy "apagar" on public.team_rooms for delete using (public.has_perm(client_id, 'equipe') and not is_general);
create policy "ver" on public.team_messages for select using (public.can_see_room(room_id));
create policy "escrever" on public.team_messages for insert with check (public.can_see_room(room_id) and auth.uid() is not null);
create policy "apagar a sua" on public.team_messages for delete using (user_id = auth.uid());
create policy "suas leituras" on public.team_reads for all using (user_id = auth.uid() and public.can_access(client_id))
  with check (user_id = auth.uid() and public.can_see_room(room_id));
select public.add_tenant_keys();

-- Mensagens chegam na hora para quem está com o chat aberto (respeitando as regras acima).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.team_messages;
  end if;
end $$;
