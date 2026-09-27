-- Foto de perfil (pasta pública avatars/<usuário>/..., cada um mexe só na própria), igual ao Motriz.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 3145728, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create policy "foto de perfil: enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);
create policy "foto de perfil: trocar" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);
create policy "foto de perfil: apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);

-- Cidade da empresa (previsão do tempo e mapa).
alter table public.clients add column if not exists city text;

-- Membros: e-mail para a lista de usuários.
alter table public.members add column if not exists email text;

-- Links de convite como no Motriz: nome, validade opcional, limite de usos, quem criou, desativar.
alter table public.invites
  add column if not exists label text,
  add column if not exists max_uses int check (max_uses is null or max_uses > 0),
  add column if not exists uses int not null default 0,
  add column if not exists active boolean not null default true,
  add column if not exists created_by_name text;
alter table public.invites alter column expires_at drop not null;

-- Perfis: descrição e as permissões novas (radar, satisfação, campanhas).
alter table public.roles add column if not exists description text;
update public.roles set perms = array(select distinct unnest(perms || '{radar,nps,campanhas}'::text[])) where name = 'Gerente';
update public.roles set perms = array(select distinct unnest(perms || '{radar,nps}'::text[])) where name = 'Atendente';
update public.roles set perms = array(select distinct unnest(perms || '{nps}'::text[])) where name = 'Recepção';

create or replace function public.clients_defaults()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into roles (client_id, name, description, perms, is_owner) values
    (new.id, 'Dono', 'Acesso total.', '{}', true),
    (new.id, 'Gerente', 'Cuida da operação: vê e mexe em tudo, menos usuários.', '{conversas,radar,agenda,clientes,nps,campanhas,relatorios,cerebro,catalogo,automacoes}', false),
    (new.id, 'Atendente', 'Atende, agenda e acompanha os clientes.', '{conversas,radar,agenda,clientes,nps}', false),
    (new.id, 'Recepção', 'Conversas, agenda e satisfação.', '{conversas,agenda,nps}', false);
  insert into client_settings (client_id) values (new.id);
  insert into ai_settings (client_id) values (new.id);
  return new;
end $$;
revoke execute on function public.clients_defaults() from public, anon, authenticated;

-- Nome de quem está logado (para registrar "quem fez").
create or replace function public.my_name(target uuid default null)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select name from members where user_id = auth.uid() and (target is null or client_id = target) and name is not null limit 1),
    (select raw_user_meta_data ->> 'full_name' from auth.users where id = auth.uid()),
    (select split_part(email, '@', 1) from auth.users where id = auth.uid())
  );
$$;

-- Dados da empresa que o dono pode mudar (plano e demais campos só a equipe Naya).
create or replace function public.update_client_profile(target uuid, new_name text, new_segment text, new_city text, new_timezone text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm(target, 'configuracoes') then raise exception 'sem permissão'; end if;
  update clients set
    name = coalesce(nullif(trim(new_name), ''), name),
    segment = coalesce(nullif(trim(new_segment), ''), segment),
    city = nullif(trim(new_city), ''),
    timezone = case when new_timezone in ('America/Sao_Paulo', 'America/Manaus', 'America/Cuiaba', 'America/Belem', 'America/Fortaleza', 'America/Recife', 'America/Bahia', 'America/Rio_Branco', 'America/Noronha') then new_timezone else timezone end
  where id = target;
end $$;

-- Teto de gasto diário com IA (em centavos de dólar), definido pelo dono.
create or replace function public.set_ai_budget(target uuid, cents int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm(target, 'configuracoes') then raise exception 'sem permissão'; end if;
  update clients set daily_ai_budget_cents = greatest(0, least(cents, 100000)) where id = target;
end $$;
