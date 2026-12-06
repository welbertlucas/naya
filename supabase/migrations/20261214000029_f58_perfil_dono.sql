-- F58: a permissão "equipe" (Usuários e permissões) não é mais o mesmo que ser dono.
-- Antes, as regras de roles, members e invites liberavam tudo para has_perm(equipe), e nada protegia o perfil de dono:
-- quem tinha "equipe" sem ser dono podia dar a si (ou a um segundo login) o perfil Dono, convidar alguém como Dono,
-- marcar um perfil como dono pela API, ou rebaixar e remover o dono da empresa.
-- Agora, mexer no que é de dono exige ser dono da empresa, equipe Naya ou o próprio servidor (sem usuário: service_role/postgres):
--   roles:   criar perfil de dono, ligar/desligar is_owner, mudar a empresa do perfil, apagar o perfil de dono;
--   members: dar o perfil de dono, tirar alguém do perfil de dono, remover um dono, mover um membro de empresa ou de usuário;
--   invites: criar ou apontar um convite para o perfil de dono.
-- O resto continua como antes (quem tem "equipe" cria perfis comuns, troca perfis comuns, convida e remove quem não é dono).
-- A trava fica no banco (gatilhos); a tela e as actions só repetem a regra com mensagens claras.

-- Pode mexer no que é de dono nesta empresa? (sem usuário = servidor; equipe Naya; ou dono da própria empresa)
-- SECURITY INVOKER: lê members/roles com as regras de acesso de quem chama (a própria linha e os perfis da empresa ficam visíveis).
create or replace function public.can_manage_owner(target uuid) returns boolean
language sql stable set search_path = public as $$
  select auth.uid() is null
    or public.is_staff()
    or exists (
      select 1 from public.members m join public.roles r on r.id = m.role_id
      where m.user_id = auth.uid() and m.client_id = target and m.client_id = r.client_id and r.is_owner
    );
$$;
revoke all on function public.can_manage_owner(uuid) from public, anon;
grant execute on function public.can_manage_owner(uuid) to authenticated, service_role;

create or replace function public.role_is_owner(role uuid) returns boolean
language sql stable set search_path = public as $$
  select coalesce((select r.is_owner from public.roles r where r.id = role), false);
$$;
revoke all on function public.role_is_owner(uuid) from public, anon;
grant execute on function public.role_is_owner(uuid) to authenticated, service_role;

create or replace function public.guard_owner_roles() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.is_owner and not public.can_manage_owner(new.client_id) then
      raise exception 'Só o dono da empresa pode criar o perfil de dono.' using errcode = '42501';
    end if;
    return new;
  elsif tg_op = 'UPDATE' then
    -- Qualquer mudança no perfil de dono, ligar/desligar is_owner ou mudar a empresa do perfil.
    if (old.is_owner or new.is_owner is distinct from old.is_owner or new.client_id is distinct from old.client_id)
       and not public.can_manage_owner(old.client_id) then
      raise exception 'Só o dono da empresa pode mudar o perfil de dono.' using errcode = '42501';
    end if;
    return new;
  else
    if old.is_owner and not public.can_manage_owner(old.client_id) then
      raise exception 'Só o dono da empresa pode apagar o perfil de dono.' using errcode = '42501';
    end if;
    return old;
  end if;
end $$;

drop trigger if exists guard_owner_roles on public.roles;
create trigger guard_owner_roles before insert or update or delete on public.roles
  for each row execute function public.guard_owner_roles();

create or replace function public.guard_owner_members() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if public.role_is_owner(new.role_id) and not public.can_manage_owner(new.client_id) then
      raise exception 'Só o dono da empresa pode dar o perfil de dono.' using errcode = '42501';
    end if;
    return new;
  elsif tg_op = 'UPDATE' then
    -- Só troca de perfil, de empresa ou de usuário interessa (nome, e-mail e setor seguem livres para quem tem "equipe").
    if (new.role_id is distinct from old.role_id or new.client_id is distinct from old.client_id or new.user_id is distinct from old.user_id)
       and (public.role_is_owner(old.role_id) or public.role_is_owner(new.role_id) or new.client_id is distinct from old.client_id or new.user_id is distinct from old.user_id)
       and not public.can_manage_owner(old.client_id) then
      raise exception 'Só o dono da empresa pode dar ou tirar o perfil de dono.' using errcode = '42501';
    end if;
    return new;
  else
    if public.role_is_owner(old.role_id) and not public.can_manage_owner(old.client_id) then
      raise exception 'Só o dono da empresa pode remover um dono.' using errcode = '42501';
    end if;
    return old;
  end if;
end $$;

drop trigger if exists guard_owner_members on public.members;
create trigger guard_owner_members before insert or update or delete on public.members
  for each row execute function public.guard_owner_members();

create or replace function public.guard_owner_invites() returns trigger
language plpgsql set search_path = public as $$
begin
  if (tg_op = 'INSERT' or new.role_id is distinct from old.role_id)
     and public.role_is_owner(new.role_id) and not public.can_manage_owner(new.client_id) then
    raise exception 'Só o dono da empresa pode convidar alguém como dono.' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists guard_owner_invites on public.invites;
create trigger guard_owner_invites before insert or update on public.invites
  for each row execute function public.guard_owner_invites();
