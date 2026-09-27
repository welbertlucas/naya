-- Conversas: respostas rápidas, notas internas, motivo de encerramento e protocolo.

-- Respostas rápidas: a equipe digita "/atalho" e o texto aparece pronto.
create table public.quick_replies (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  shortcut text not null check (shortcut ~ '^[a-z0-9_-]{1,30}$'),
  title text not null check (length(trim(title)) between 1 and 80),
  body text not null check (length(trim(body)) between 1 and 2000),
  category text,
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (client_id, shortcut)
);

-- Nota interna na conversa: só a equipe vê, nunca vai para o cliente.
create table public.conversation_notes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  author_name text,
  body text not null check (length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index conversation_notes_conv_idx on public.conversation_notes (conversation_id, created_at);
create or replace function public.conversation_notes_author()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    new.user_id := auth.uid();
    new.author_name := coalesce(public.my_name(new.client_id), 'Equipe');
  end if;
  new.created_at := now();
  return new;
end $$;
create trigger conversation_notes_author before insert on public.conversation_notes for each row execute function public.conversation_notes_author();

-- Motivos de encerramento (cada empresa ajusta a lista).
create table public.close_reasons (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  sort int not null default 0,
  active boolean not null default true,
  unique (client_id, name)
);
alter table public.conversations
  add column if not exists close_reason text,
  add column if not exists closed_by_name text,
  add column if not exists protocol text;

create or replace function public.close_reasons_defaults()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into close_reasons (client_id, name, sort) values
    (new.id, 'Agendou', 1), (new.id, 'Tirou dúvida', 2), (new.id, 'Remarcou ou cancelou', 3), (new.id, 'Reclamação', 4),
    (new.id, 'Cliente parou de responder', 5), (new.id, 'Outro', 6)
  on conflict do nothing;
  return new;
end $$;
create trigger clients_close_reasons after insert on public.clients for each row execute function public.close_reasons_defaults();
insert into public.close_reasons (client_id, name, sort)
select c.id, x.name, x.sort from public.clients c cross join (values ('Agendou', 1), ('Tirou dúvida', 2), ('Remarcou ou cancelou', 3), ('Reclamação', 4), ('Cliente parou de responder', 5), ('Outro', 6)) as x(name, sort)
on conflict do nothing;

-- Protocolo do atendimento: data + número do dia (ex.: 20261005-0007), no fuso da empresa.
create or replace function public.conversations_protocol()
returns trigger language plpgsql security definer set search_path = public as $$
declare tz text; d text;
begin
  if new.protocol is not null then return new; end if;
  select timezone into tz from clients where id = new.client_id;
  d := to_char(coalesce(new.created_at, now()) at time zone coalesce(tz, 'America/Sao_Paulo'), 'YYYYMMDD');
  perform pg_advisory_xact_lock(hashtext(new.client_id::text || d));
  new.protocol := d || '-' || lpad((select count(*) + 1 from conversations where client_id = new.client_id and protocol like d || '-%')::text, 4, '0');
  return new;
end $$;
create trigger conversations_protocol before insert on public.conversations for each row execute function public.conversations_protocol();
update public.conversations v set protocol = x.p from (
  select id, to_char(created_at at time zone 'America/Sao_Paulo', 'YYYYMMDD') || '-' ||
    lpad(row_number() over (partition by client_id, to_char(created_at at time zone 'America/Sao_Paulo', 'YYYYMMDD') order by created_at, id)::text, 4, '0') as p
  from public.conversations) x
where v.id = x.id and v.protocol is null;
create unique index conversations_protocol_idx on public.conversations (client_id, protocol);

-- Encerramentos por motivo no período (Dashboard).
create or replace function public.close_reasons_report(target uuid, date_from timestamptz, date_to timestamptz)
returns table (reason text, total bigint) language sql stable set search_path = public as $$
  select coalesce(close_reason, 'Sem motivo'), count(*)
  from conversations where client_id = target and status = 'encerrada' and closed_at >= date_from and closed_at < date_to
  group by 1 order by 2 desc;
$$;

alter table public.quick_replies enable row level security;
alter table public.conversation_notes enable row level security;
alter table public.close_reasons enable row level security;
create policy "ver" on public.quick_replies for select using (public.has_perm(client_id, 'conversas'));
create policy "alterar" on public.quick_replies for all using (public.has_perm(client_id, 'conversas')) with check (public.has_perm(client_id, 'conversas'));
create policy "ver" on public.conversation_notes for select using (public.has_perm(client_id, 'conversas'));
create policy "escrever" on public.conversation_notes for insert with check (public.has_perm(client_id, 'conversas') and auth.uid() is not null);
create policy "apagar a sua" on public.conversation_notes for delete using (user_id = auth.uid());
create policy "ver" on public.close_reasons for select using (public.can_access(client_id));
create policy "alterar" on public.close_reasons for all using (public.has_perm(client_id, 'configuracoes')) with check (public.has_perm(client_id, 'configuracoes'));
select public.add_tenant_keys();
