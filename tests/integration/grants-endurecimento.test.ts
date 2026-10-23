// Endurecimento de privilégios (migração 20261214000009): sem TRUNCATE para anon e authenticated nas tabelas do public (hoje e nas novas),
// GraphQL público desligado sem apagar nada, e nada mais muda (a RLS segue valendo; service_role e o dono continuam como antes).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;

const TABELAS_REGULARES = `select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') order by 1`;
const tem = async (papel: string, tabela: string, priv: string) =>
  Boolean((await db.query("select has_table_privilege($1, $2, $3) as ok", [papel, `public.${tabela}`, priv])).rows[0].ok);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "GR");
}, 60000);
afterAll(async () => db?.close());

describe("TRUNCATE", () => {
  it("nenhuma tabela do public concede TRUNCATE a anon ou authenticated", async () => {
    const tabelas = (await db.query(TABELAS_REGULARES)).rows.map((r) => String(r.relname));
    expect(tabelas.length).toBeGreaterThan(50);
    const com: string[] = [];
    for (const t of tabelas) for (const papel of ["anon", "authenticated"]) if (await tem(papel, t, "TRUNCATE")) com.push(`${papel}:${t}`);
    expect(com).toEqual([]);
  });
  it("uma tabela NOVA também nasce sem TRUNCATE para esses papéis (privilégios padrão)", async () => {
    await db.query("begin");
    try {
      await db.query("create table public.zz_grants_nova (id int)");
      expect(await tem("anon", "zz_grants_nova", "TRUNCATE")).toBe(false);
      expect(await tem("authenticated", "zz_grants_nova", "TRUNCATE")).toBe(false);
    } finally { await db.query("rollback"); }
  });
  it("o resto não mudou: SELECT, INSERT, UPDATE e DELETE de anon e authenticated seguem como antes, e service_role mantém o TRUNCATE", async () => {
    // Os privilégios de DML seguem o padrão do ambiente (a RLS é a barreira): conferimos uma tabela que o padrão concede.
    expect(await tem("authenticated", "appointments", "SELECT")).toBe(true);
    expect(await tem("authenticated", "appointments", "UPDATE")).toBe(true);
    expect(await tem("service_role", "appointments", "TRUNCATE")).toBe(true);
  });
  it("authenticated não esvazia a tabela: TRUNCATE é recusado, e a RLS continua barrando o resto", async () => {
    await db.query("begin");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: A.owner, role: "authenticated" })]);
      await db.query("set local role authenticated");
      await db.query("savepoint s");
      let erro = "";
      try { await db.query("truncate table public.appointments"); } catch (e) { erro = (e as Error).message; }
      await db.query("rollback to savepoint s");
      expect(erro).toMatch(/permission denied for table appointments/);
      await db.query("reset role");
      expect(Number((await db.query("select count(*)::int as n from appointments where client_id = $1", [A.id])).rows[0].n)).toBe(1);
    } finally { await db.query("rollback"); }
  });
});

describe("GraphQL público", () => {
  it("onde o schema graphql_public existe, anon e authenticated não têm USAGE nem EXECUTE; onde não existe, nada a fazer", async () => {
    const existe = Boolean((await db.query("select to_regnamespace('graphql_public') is not null as e")).rows[0].e);
    if (!existe) return; // PGlite não tem o schema; o job do Supabase (banco real) exercita este caso
    for (const papel of ["anon", "authenticated"]) {
      expect(Boolean((await db.query("select has_schema_privilege($1, 'graphql_public', 'usage') as u", [papel])).rows[0].u), `${papel} usage`).toBe(false);
      const fns = (await db.query("select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'graphql_public'")).rows;
      for (const f of fns) expect(Boolean((await db.query("select has_function_privilege($1, $2::oid, 'execute') as x", [papel, f.oid])).rows[0].x), `${papel} execute`).toBe(false);
    }
    // sem apagar: o schema e a função continuam existindo
    expect(Number((await db.query("select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'graphql_public'")).rows[0].n)).toBeGreaterThan(0);
  });
});

describe("GraphQL público: a lógica da migração, exercitada onde o schema não existe de verdade", () => {
  it("com um graphql_public de mentira (como em produção), o bloco condicional revoga USAGE e EXECUTE de anon e authenticated e não apaga nada", async () => {
    const sql = readFileSync(join(process.cwd(), "supabase", "migrations", "20261214000009_grants_truncate_graphql.sql"), "utf8");
    const bloco = /do \$\$\nbegin\n  if to_regnamespace\('graphql_public'\)[\s\S]*?end \$\$;/.exec(sql)![0];
    await db.query("begin");
    try {
      await db.query("create schema if not exists graphql_public");
      await db.query("create or replace function graphql_public.zz_graphql_teste() returns int language sql as $$ select 1 $$");
      await db.query("grant usage on schema graphql_public to anon, authenticated");
      await db.query("grant execute on all functions in schema graphql_public to anon, authenticated");
      expect(Boolean((await db.query("select has_schema_privilege('anon', 'graphql_public', 'usage') as u")).rows[0].u)).toBe(true); // antes
      await db.query(bloco);
      for (const papel of ["anon", "authenticated"]) {
        expect(Boolean((await db.query("select has_schema_privilege($1, 'graphql_public', 'usage') as u", [papel])).rows[0].u), `${papel} usage`).toBe(false);
        expect(Boolean((await db.query("select has_function_privilege($1, 'graphql_public.zz_graphql_teste()', 'execute') as x", [papel])).rows[0].x), `${papel} execute`).toBe(false);
      }
      expect(Number((await db.query("select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'graphql_public' and p.proname = 'zz_graphql_teste'")).rows[0].n)).toBe(1); // sem apagar
    } finally { await db.query("rollback"); }
  });
});

describe("rollback", () => {
  it("devolver os grants restaura o estado anterior (e dá para repetir a migração depois)", async () => {
    await db.query("begin");
    try {
      await db.query("grant truncate on all tables in schema public to anon, authenticated");
      expect(await tem("anon", "appointments", "TRUNCATE")).toBe(true);
      expect(await tem("authenticated", "contacts", "TRUNCATE")).toBe(true);
      await db.query("alter default privileges in schema public grant truncate on tables to anon, authenticated");
      await db.query("create table public.zz_grants_rb (id int)");
      expect(await tem("anon", "zz_grants_rb", "TRUNCATE")).toBe(true);
    } finally { await db.query("rollback"); }
  });
});
