// Migração 20261214000022 (M2): a view contact_crm ganha a coluna created_at (a data de cadastro do contato), a última da lista; nada mais muda; a RLS de quem consulta continua valendo; e o rollback.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const raiz = process.cwd();
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000022_contact_crm_created_at.down.sql"), "utf8");
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000022_contact_crm_created_at.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const colunas = async () => (await db.query("select attname from pg_attribute where attrelid = 'public.contact_crm'::regclass and attnum > 0 and not attisdropped order by attnum")).rows.map((r) => r.attname as string);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "CA");
  B = await company(db, "CB");
}, 90000);
afterAll(async () => db?.close());

describe("view contact_crm com created_at", () => {
  it("created_at vem logo depois de visits e é a data de cadastro do contato", async () => {
    const cols = await colunas();
    expect(cols.indexOf("created_at")).toBe(cols.indexOf("visits") + 1); // created_at veio logo depois da que era a última (as colunas do EVO vieram depois, na 0024)
    const id = (await db.query("insert into contacts (client_id, name, created_at) values ($1, 'Antiga', '2026-01-05T10:00:00Z') returning id", [A.id])).rows[0].id;
    const r = await db.query("select created_at from contact_crm where id = $1", [id]);
    expect(new Date(r.rows[0].created_at as string).toISOString()).toBe("2026-01-05T10:00:00.000Z");
  });
  it("continua security_invoker: o dono de uma empresa não vê os contatos da outra", async () => {
    const id = (await db.query("insert into contacts (client_id, name) values ($1, 'Da empresa B') returning id", [B.id])).rows[0].id;
    const r = await db.as({ user: A.owner }, "select id from contact_crm where id = $1", [id]);
    expect(r.rows).toHaveLength(0);
    expect(String((await db.query("select reloptions::text as o from pg_class where oid = 'public.contact_crm'::regclass")).rows[0].o)).toContain("security_invoker=true");
  });
  it("filtrar por created_at funciona (nos últimos N dias e há mais de N dias)", async () => {
    const velho = (await db.query("insert into contacts (client_id, name, created_at) values ($1, 'Velho', now() - interval '40 days') returning id", [A.id])).rows[0].id;
    const novo = (await db.query("insert into contacts (client_id, name, created_at) values ($1, 'Novo', now() - interval '2 days') returning id", [A.id])).rows[0].id;
    const recentes = (await db.query("select id from contact_crm where client_id = $1 and created_at >= now() - interval '7 days'", [A.id])).rows.map((r) => r.id);
    expect(recentes).toContain(novo);
    expect(recentes).not.toContain(velho);
    const antigos = (await db.query("select id from contact_crm where client_id = $1 and created_at < now() - interval '30 days'", [A.id])).rows.map((r) => r.id);
    expect(antigos).toContain(velho);
    expect(antigos).not.toContain(novo);
  });
});

describe("rollback", () => {
  it("a descida tira a coluna e mantém as outras e as permissões; subir de novo traz a coluna de volta", async () => {
    await db.query("begin");
    try {
      await roda(DESCIDA);
      const sem = await colunas();
      expect(sem).not.toContain("created_at");
      expect(sem.at(-1)).toBe("visits");
      const privs = (await db.query("select has_table_privilege('authenticated', 'public.contact_crm', 'select') as a, has_table_privilege('service_role', 'public.contact_crm', 'select') as s")).rows[0];
      expect(privs).toEqual({ a: true, s: true });
      await roda(SUBIDA);
      expect((await colunas()).at(-1)).toBe("created_at");
    } finally { await db.query("rollback"); }
  });
});
