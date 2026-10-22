// Troca do modo da regra de módulos (migração 20261214000006): vira evento 'enforcement_changed' no histórico, com quem trocou e de/para.
// Não muda dado nenhum nem o comportamento dos modos. Banco de verdade.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let staff: string;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "EA");
  staff = await staffUser(db);
}, 60000);
afterAll(async () => db?.close());

async function tx<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try { return await fn(); } finally { await db.query("rollback"); }
}
const events = async (c: Company) =>
  (await db.query("select module_key, action, by_user, summary from client_module_events where client_id = $1 and action = 'enforcement_changed' order by created_at, id", [c.id])).rows as { module_key: string; action: string; by_user: string | null; summary: { from: string; to: string } }[];

describe("auditoria da troca do modo", () => {
  it("cada troca registra de/para, para a empresa inteira ('*')", async () => {
    await tx(async () => {
      await db.query("update clients set module_enforcement = 'shadow' where id = $1", [A.id]);
      await db.query("update clients set module_enforcement = 'on' where id = $1", [A.id]);
      await db.query("update clients set module_enforcement = 'off' where id = $1", [A.id]);
      const ev = await events(A);
      // Na mesma transação created_at é igual (now()), então a ordem entre eles não é garantida: confere o conjunto.
      expect(ev).toHaveLength(3);
      expect(ev.map((e) => e.summary)).toEqual(expect.arrayContaining([{ from: "off", to: "shadow" }, { from: "shadow", to: "on" }, { from: "on", to: "off" }]));
      expect(ev.every((e) => e.module_key === "*")).toBe(true);
    });
  });
  it("gravar o mesmo modo, ou mexer em outra coluna, não registra nada", async () => {
    await tx(async () => {
      await db.query("update clients set module_enforcement = 'off' where id = $1", [A.id]);
      await db.query("update clients set name = name || ' x' where id = $1", [A.id]);
      expect(await events(A)).toEqual([]);
    });
  });
  it("registra quem trocou (a equipe Naya, pela sessão)", async () => {
    await tx(async () => {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: staff, role: "authenticated" })]);
      await db.query("set local role authenticated");
      await db.query("update clients set module_enforcement = 'shadow' where id = $1", [A.id]);
      await db.query("reset role");
      const [e] = await events(A);
      expect(e.by_user).toBe(staff);
    });
  });
  it("os eventos antigos continuam válidos e o histórico segue sem escrita pelo app", async () => {
    await tx(async () => {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: staff, role: "authenticated" })]);
      await db.query("set local role authenticated");
      await rejects(db.query("insert into client_module_events (client_id, module_key, action) values ($1, '*', 'enforcement_changed')", [A.id]));
    });
  });
  it("a função do gatilho não é executável pelo app", async () => {
    const r = await db.query("select has_function_privilege('authenticated', 'public.clients_enforcement_audit()', 'execute') as a, has_function_privilege('anon', 'public.clients_enforcement_audit()', 'execute') as n, has_function_privilege('service_role', 'public.clients_enforcement_audit()', 'execute') as s");
    expect(r.rows[0]).toEqual({ a: false, n: false, s: true });
  });
});
