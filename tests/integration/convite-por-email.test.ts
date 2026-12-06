// Usuários só por cadastro (decisão do dono de 06/12/2026): convite ativo sempre preso a um e-mail; o uso é marcado de uma vez só
// (use_invite, F65) e só o servidor marca. Empresa logada e visitante não chamam use_invite.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let role: string;
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0];

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "CE");
  role = String((await one("select id from roles where client_id = $1 and name = 'Atendente'", [A.id])).id);
}, 90000);
afterAll(async () => db?.close());

describe("convite preso ao e-mail", () => {
  it("convite ativo sem e-mail é recusado; desativado sem e-mail continua valendo como histórico", async () => {
    expect(await rejects(db.query("insert into invites (client_id, role_id) values ($1, $2)", [A.id, role]))).toMatch(/invites_email_when_active/);
    expect((await db.query("insert into invites (client_id, role_id, active) values ($1, $2, false) returning id", [A.id, role])).rows).toHaveLength(1);
  });
  it("e-mail sempre em minúsculas", async () => {
    expect(await rejects(db.query("insert into invites (client_id, role_id, email) values ($1, $2, 'Ana@Exemplo.com')", [A.id, role]))).toBeTruthy();
  });
});

describe("use_invite (F65)", () => {
  const make = async (extra = "") => String((await one(`insert into invites (client_id, role_id, email, max_uses${extra ? ", expires_at" : ""}) values ($1, $2, 'ana@exemplo.com', 1${extra ? `, ${extra}` : ""}) returning id`, [A.id, role])).id);
  it("uso único: o primeiro marca, o segundo é recusado", async () => {
    const id = await make();
    expect((await one("select public.use_invite($1) as ok", [id])).ok).toBe(true);
    expect((await one("select public.use_invite($1) as ok", [id])).ok).toBe(false);
    expect((await one("select uses, used_at is not null as marcado from invites where id = $1", [id]))).toMatchObject({ uses: 1, marcado: true });
  });
  it("vencido ou desativado não marca", async () => {
    const old = await make("now() - interval '1 day'");
    expect((await one("select public.use_invite($1) as ok", [old])).ok).toBe(false);
    const off = await make();
    await db.query("update invites set active = false where id = $1", [off]);
    expect((await one("select public.use_invite($1) as ok", [off])).ok).toBe(false);
  });
  it("só o servidor chama: dono da empresa e visitante não", async () => {
    const id = await make();
    expect(await rejects(db.as({ user: A.owner }, "select public.use_invite($1)", [id]))).toBeTruthy();
    expect(await rejects(db.as("anon", "select public.use_invite($1)", [id]))).toBeTruthy();
    expect((await one("select uses from invites where id = $1", [id])).uses).toBe(0);
  });
});
