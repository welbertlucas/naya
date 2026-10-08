-- F03 (etapa final): as 6 funções SECURITY DEFINER usadas pelas políticas de RLS deixam de ser executáveis por PUBLIC e anon.
-- Continuam executáveis por authenticated (o RLS roda com o papel de quem consulta) e service_role.
-- Só muda quem pode EXECUTAR; corpo, search_path, owner e demais propriedades não mudam, e nenhuma política muda.
-- Efeito para quem não tem login: consulta às tabelas protegidas passa a dar "permission denied for function" em vez de
-- voltar vazia (continua sem ler nada). Nenhum fluxo sem login depende destas funções: as páginas públicas e as rotas de
-- servidor usam service_role, que ignora o RLS (investigação de 08/10/2026, ver docs/FALTA.md, F03).
-- Idempotente: revoke e grant podem ser repetidos sem efeito colateral.

revoke execute on function public.is_staff() from public, anon;
revoke execute on function public.access_clients() from public, anon;
revoke execute on function public.perm_clients(text) from public, anon;
revoke execute on function public.has_perm(uuid, text) from public, anon;
revoke execute on function public.can_access(uuid) from public, anon;
revoke execute on function public.can_see_room(uuid) from public, anon;
grant execute on function public.is_staff() to authenticated, service_role;
grant execute on function public.access_clients() to authenticated, service_role;
grant execute on function public.perm_clients(text) to authenticated, service_role;
grant execute on function public.has_perm(uuid, text) to authenticated, service_role;
grant execute on function public.can_access(uuid) to authenticated, service_role;
grant execute on function public.can_see_room(uuid) to authenticated, service_role;
