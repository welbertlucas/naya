-- F65: achar o login de um e-mail direto no banco, sem o limite de 1.000 usuários do listUsers (convite em Usuários e autorização
-- da equipe Naya no onboarding). Só o servidor (service_role) chama; devolve só o id, nunca outros dados do login.
-- REVERSÃO: drop function public.auth_user_id_by_email(text);
create or replace function public.auth_user_id_by_email(p_email text) returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from auth.users u where lower(u.email) = lower(trim(p_email)) limit 1;
$$;
revoke all on function public.auth_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.auth_user_id_by_email(text) to service_role;
