-- Endurecimento de privilégios (auditoria de produção de 23/10/2026): tira o TRUNCATE de anon e authenticated e desliga, sem apagar, o GraphQL público.
--
-- 1) TRUNCATE. O padrão do Supabase concede TUDO (inclusive TRUNCATE) a anon e authenticated em toda tabela nova. TRUNCATE não passa pela RLS:
--    quem tivesse execução de SQL com esses papéis esvaziaria a tabela inteira, de todas as empresas. A API REST não tem esse verbo e o app não usa
--    TRUNCATE com esses papéis (nenhum uso em src/ nem em scripts/), então o efeito no app é zero. service_role e o dono do banco não mudam.
--    Também ajusta os privilégios padrão (de quem roda esta migração) para que tabelas NOVAS não nasçam com TRUNCATE para esses papéis.
--
-- 2) GraphQL. Em produção os schemas graphql e graphql_public existem e anon e authenticated têm USAGE e EXECUTE em graphql_public.graphql(...),
--    mas a extensão pg_graphql não está instalada (endpoint provavelmente inoperante) e ninguém usa GraphQL. Revoga USAGE do schema (de anon e authenticated)
--    e EXECUTE das funções (de PUBLIC, anon e authenticated), sem apagar o schema nem a função. O USAGE sozinho já impede a chamada; o EXECUTE fecha o resto.
--    Limite: a plataforma (supabase_admin) pode reaplicar esses grants numa atualização do projeto. Condicional: onde o schema não existe (ex.: o banco de teste em PGlite) não faz nada.
--
-- Não mexe em SELECT, INSERT, UPDATE nem DELETE (a RLS segue sendo a barreira de dados; revogar o DML de anon é outra etapa, depois de verificar o uso).
-- Rollback (testado em tests/integration/grants-endurecimento.test.ts):
--   grant truncate on all tables in schema public to anon, authenticated;
--   alter default privileges in schema public grant truncate on tables to anon, authenticated;
--   grant usage on schema graphql_public to anon, authenticated;
--   grant execute on all functions in schema graphql_public to anon, authenticated;   -- só onde o schema existe (o EXECUTE do PUBLIC não é refeito)

do $$
declare t record;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') loop
    execute format('revoke truncate on table public.%I from anon, authenticated', t.relname);
  end loop;
end $$;

alter default privileges in schema public revoke truncate on tables from anon, authenticated;

do $$
begin
  if to_regnamespace('graphql_public') is not null then
    revoke usage on schema graphql_public from anon, authenticated;
    revoke execute on all functions in schema graphql_public from public, anon, authenticated; -- PUBLIC também: função nova dá EXECUTE ao PUBLIC, que anon herda
  end if;
end $$;
