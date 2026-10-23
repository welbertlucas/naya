-- Endurecimento de privilégios (auditoria de produção de 23/10/2026): tira o TRUNCATE de anon e authenticated.
--
-- O padrão do Supabase concede TUDO (inclusive TRUNCATE) a anon e authenticated em toda tabela nova. TRUNCATE não passa pela RLS: quem tivesse execução de
-- SQL com esses papéis esvaziaria a tabela inteira, de todas as empresas. A API REST não tem esse verbo e o app não usa TRUNCATE com esses papéis (nenhum uso
-- em src/ nem em scripts/), então o efeito no app é zero. service_role e o dono do banco não mudam. Também ajusta os privilégios padrão (de quem roda esta
-- migração) para que tabelas NOVAS não nasçam com TRUNCATE para esses papéis.
--
-- Não mexe em SELECT, INSERT, UPDATE nem DELETE (a RLS segue sendo a barreira de dados; revogar o DML de anon é outra etapa, depois de verificar o uso).
--
-- GraphQL: NÃO está aqui. Um ensaio em produção (desfeito) mostrou que o schema graphql_public e a função graphql() pertencem ao supabase_admin e que o papel
-- postgres, que roda as migrações, não consegue revogar o que o supabase_admin concedeu (o REVOKE passa sem erro e sem efeito). Em produção a extensão
-- pg_graphql também não está instalada, então o endpoint já está inoperante. Desligar de verdade exige a plataforma (painel do Supabase), não uma migração.
--
-- Rollback (testado em tests/integration/grants-endurecimento.test.ts):
--   grant truncate on all tables in schema public to anon, authenticated;
--   alter default privileges in schema public grant truncate on tables to anon, authenticated;

do $$
declare t record;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') loop
    execute format('revoke truncate on table public.%I from anon, authenticated', t.relname);
  end loop;
end $$;

alter default privileges in schema public revoke truncate on tables from anon, authenticated;
