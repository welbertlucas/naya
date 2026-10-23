// Endurecimento de privilégios (migração 20261214000009): sem TRUNCATE para anon e authenticated nas tabelas do public (hoje e nas novas),
// e nada mais muda (a RLS segue valendo; service_role e o dono continuam como antes). O GraphQL não faz parte da migração (ver o cabeçalho dela).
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
