-- Endurecimento de privilégios, passos 3b e 3c (auditoria de produção de 23/10/2026): anon deixa de ter qualquer privilégio em tabelas e de executar funções do public.
--
-- Por quê: a chave publicável vai no navegador, então qualquer pessoa na internet chama a API como anon, sem passar pelo app. A varredura do código
-- (docs/VARREDURA_USO_ANON.md) mostrou que nenhum caminho do app usa anon em tabela ou função (Auth usa a chave publicável, mas não passa pelo public), e a consulta
-- agregada aos logs da API de produção (24h, 22 a 23/10/2026) confirmou: zero requisições a /rest/v1 ou /graphql com chave publicável sem JWT. A RLS continua sendo
-- a barreira de dados; isto tira a segunda linha de defesa que faltava (privilégio) para o papel que ninguém usa.
--
-- 3b: revoga todos os privilégios de anon em tabelas, views e afins do public. Não toca em authenticated nem em service_role.
-- 3c: revoga o EXECUTE de anon e do PUBLIC (que anon herda) em todas as funções do public, e devolve o EXECUTE a authenticated e service_role SÓ onde cada um já tinha
--     (o efeito sobre authenticated e service_role é zero). Revogar só de anon não bastaria: funções novas dão EXECUTE ao PUBLIC.
-- Privilégios padrão: tabelas e funções NOVAS (criadas por quem roda a migração) já nascem sem acesso de anon. O revoke do PUBLIC nos padrões é global para o dono
-- (o padrão do PUBLIC não é por schema); authenticated e service_role seguem recebendo EXECUTE pelas concessões explícitas do padrão do Supabase.
--
-- Fora daqui: objetos da plataforma (supabase_admin), GraphQL (não revogável por migração, e a pg_graphql nem está instalada em produção), sequências e Storage.
--
-- Rollback (testado em tests/integration/grants-anon.test.ts):
--   grant select, insert, update, delete on all tables in schema public to anon;
--   grant execute on all functions in schema public to anon;
--   alter default privileges in schema public grant select, insert, update, delete on tables to anon;
--   alter default privileges in schema public grant execute on functions to anon;
--   alter default privileges grant execute on functions to public;

do $$
declare r record;
begin
  -- 3b: tabelas, partições, views, views materializadas e tabelas externas
  for r in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f') loop
    execute format('revoke all privileges on table public.%I from anon', r.relname);
  end loop;
end $$;

do $$
declare
  r record;
  auth_tinha boolean;
  svc_tinha boolean;
begin
  -- 3c: funções (sem as que pertencem a extensões)
  for r in
    select p.oid, p.oid::regprocedure as assinatura
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prokind in ('f', 'p')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    auth_tinha := has_function_privilege('authenticated', r.oid, 'EXECUTE');
    svc_tinha := has_function_privilege('service_role', r.oid, 'EXECUTE');
    execute format('revoke execute on function %s from public, anon', r.assinatura);
    if auth_tinha then execute format('grant execute on function %s to authenticated', r.assinatura); end if;
    if svc_tinha then execute format('grant execute on function %s to service_role', r.assinatura); end if;
  end loop;
end $$;

alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from anon;
alter default privileges revoke execute on functions from public;
