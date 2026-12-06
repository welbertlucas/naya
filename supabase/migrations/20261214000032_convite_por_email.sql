-- Usuários (decisão do dono de 06/12/2026): acesso só por cadastro feito por quem tem a permissão "equipe" (nome, e-mail e perfil).
-- Sai o link de convite aberto, que qualquer pessoa com o link usava para entrar. O link que ainda existe é o reserva, criado quando
-- o e-mail automático não sai: ele fica preso ao e-mail cadastrado e só essa pessoa entra por ele.
-- Também fecha a F65: o uso do convite passa a ser contado de forma atômica (use_invite), sem dois acessos ao mesmo tempo no mesmo convite.

alter table public.invites add column if not exists email text check (email is null or email = lower(email));

-- Links abertos que já existem param de valer.
update public.invites set active = false where email is null and active;

-- Convite ativo sempre tem e-mail.
alter table public.invites add constraint invites_email_when_active check (email is not null or not active);

-- Marca um uso do convite, só se ainda couber (ativo, no prazo e abaixo do limite). true = usou agora; false = não vale mais.
create or replace function public.use_invite(p_invite uuid) returns boolean
language plpgsql set search_path = public as $$
begin
  update public.invites set uses = uses + 1, used_at = now()
    where id = p_invite and active and (expires_at is null or expires_at > now()) and (max_uses is null or uses < max_uses);
  return found;
end $$;
revoke all on function public.use_invite(uuid) from public, anon, authenticated;
grant execute on function public.use_invite(uuid) to service_role;
