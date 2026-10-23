// Endurecimento de privilégios, passos 3b e 3c (migração 20261214000010): anon não tem privilégio nenhum nas tabelas do public nem executa funções do public
// (hoje e nas novas); authenticated e service_role seguem exatamente como antes. A RLS não muda.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";

let db: TestDb;
const MIGRACAO = readFileSync(join(process.cwd(), "supabase", "migrations", "20261214000010_grants_anon.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));

const RELACOES = `select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','f') order by 1`;
const FUNCOES = `select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f','p')
  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') order by 1`;
const PRIVS_TABELA = "SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER";
const tabela = async (papel: string, t: string, priv = PRIVS_TABELA) =>
  Boolean((await db.query("select has_table_privilege($1, $2, $3) as ok", [papel, `public.${t}`, priv])).rows[0].ok);
const funcao = async (papel: string, f: string) =>
  Boolean((await db.query("select has_function_privilege($1, $2::regprocedure, 'EXECUTE') as ok", [papel, f])).rows[0].ok);

beforeAll(async () => { db = await openDb(); }, 60000);
afterAll(async () => db?.close());

describe("3b: tabelas", () => {
  it("anon não tem nenhum privilégio em nenhuma tabela, partição ou view do public", async () => {
    const rels = (await db.query(RELACOES)).rows.map((r) => String(r.relname));
    expect(rels.length).toBeGreaterThan(50);
    const com: string[] = [];
    for (const t of rels) if (await tabela("anon", t)) com.push(t);
    expect(com).toEqual([]);
  });
  it("authenticated e service_role seguem com o acesso de antes", async () => {
    expect(await tabela("authenticated", "appointments", "SELECT")).toBe(true);
    expect(await tabela("authenticated", "appointments", "UPDATE")).toBe(true);
    expect(await tabela("service_role", "appointments", "SELECT,INSERT,UPDATE,DELETE")).toBe(true);
  });
  it("uma chamada como anon é recusada por privilégio (antes mesmo da RLS)", async () => {
    let erro = "";
    try { await db.as("anon", "select count(*) from appointments"); } catch (e) { erro = (e as Error).message; }
    expect(erro).toMatch(/permission denied for table appointments/);
  });
  it("uma tabela NOVA nasce sem acesso de anon e com o acesso de authenticated (privilégios padrão)", async () => {
    await db.query("begin");
    try {
      await db.query("create table public.zz_anon_nova (id int)");
      expect(await tabela("anon", "zz_anon_nova")).toBe(false);
      expect(await tabela("authenticated", "zz_anon_nova", "SELECT")).toBe(true);
    } finally { await db.query("rollback"); }
  });
});

describe("3c: funções", () => {
  it("anon não executa nenhuma função do public (nem herdando do PUBLIC)", async () => {
    const fns = (await db.query(FUNCOES)).rows.map((r) => String(r.f));
    expect(fns.length).toBeGreaterThan(50);
    const com: string[] = [];
    for (const f of fns) if (await funcao("anon", f)) com.push(f);
    expect(com).toEqual([]);
  });
  it("nenhuma função do public concede EXECUTE ao PUBLIC", async () => {
    const r = await db.query(`select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f','p')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')`);
    expect(r.rows).toEqual([]);
  });
  it("authenticated e service_role seguem executando o que o app usa", async () => {
    for (const f of ["is_staff", "my_perms", "claim_automation_runs"]) {
      const sig = String((await db.query("select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1 limit 1", [f])).rows[0]?.f);
      expect(sig, `função ${f} não encontrada`).not.toBe("undefined");
      expect(await funcao("service_role", sig)).toBe(true);
    }
    const sig = String((await db.query("select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'my_perms' limit 1")).rows[0].f);
    expect(await funcao("authenticated", sig)).toBe(true);
  });
  it("uma função NOVA nasce sem EXECUTE para anon e para o PUBLIC, e com EXECUTE para authenticated", async () => {
    await db.query("begin");
    try {
      await db.query("create function public.zz_anon_fn() returns int language sql as 'select 1'");
      expect(await funcao("anon", "public.zz_anon_fn()")).toBe(false);
      expect(await funcao("authenticated", "public.zz_anon_fn()")).toBe(true);
      expect(await funcao("service_role", "public.zz_anon_fn()")).toBe(true);
    } finally { await db.query("rollback"); }
  });
  it("a migração só tira de anon e do PUBLIC: quem já NÃO executava uma função continua sem executar (não alarga nada) e repetir a migração é inofensivo", async () => {
    await db.query("begin");
    try {
      await db.query("create function public.zz_anon_restrita() returns int language sql as 'select 1'");
      await db.query("revoke execute on function public.zz_anon_restrita() from public, anon, authenticated");
      await db.query("grant execute on function public.zz_anon_restrita() to anon"); // simula o estado anterior à migração
      await roda(MIGRACAO);
      expect(await funcao("anon", "public.zz_anon_restrita()")).toBe(false);
      expect(await funcao("authenticated", "public.zz_anon_restrita()")).toBe(false);
      expect(await funcao("service_role", "public.zz_anon_restrita()")).toBe(true);
    } finally { await db.query("rollback"); }
  });
});

describe("rollback", () => {
  it("devolver os grants restaura o estado anterior", async () => {
    await db.query("begin");
    try {
      await db.query("grant select, insert, update, delete on all tables in schema public to anon");
      await db.query("grant execute on all functions in schema public to anon");
      await db.query("alter default privileges in schema public grant select, insert, update, delete on tables to anon");
      await db.query("alter default privileges in schema public grant execute on functions to anon");
      await db.query("alter default privileges grant execute on functions to public");
      expect(await tabela("anon", "appointments", "SELECT")).toBe(true);
      const sig = String((await db.query("select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'my_perms' limit 1")).rows[0].f);
      expect(await funcao("anon", sig)).toBe(true);
      await db.query("create table public.zz_anon_rb (id int)");
      expect(await tabela("anon", "zz_anon_rb", "SELECT")).toBe(true);
    } finally { await db.query("rollback"); }
  });
});
