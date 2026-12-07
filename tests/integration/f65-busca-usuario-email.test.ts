// F65, migração 20261214000035: auth_user_id_by_email acha o login direto no banco (sem o limite de 1.000 do listUsers).
// Só o servidor chama: pessoa logada e visitante não descobrem se um e-mail tem conta.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
const user = "00000000-0000-4000-8000-00000000f065";

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "F65");
  await db.query("insert into auth.users (id, email) values ($1, 'Pessoa.F65@Teste.naya') on conflict (id) do nothing", [user]);
}, 90000);
afterAll(async () => db?.close());

describe("F65: auth_user_id_by_email", () => {
  it("acha o login sem diferenciar maiúsculas e espaços; e-mail sem conta devolve nulo", async () => {
    expect((await db.query("select public.auth_user_id_by_email(' pessoa.f65@teste.NAYA ') as id")).rows[0].id).toBe(user);
    expect((await db.query("select public.auth_user_id_by_email('ninguem@teste.naya') as id")).rows[0].id).toBeNull();
  });
  it("pessoa logada e visitante não podem chamar", async () => {
    expect(await rejects(db.as({ user: A.owner }, "select public.auth_user_id_by_email('pessoa.f65@teste.naya')"))).toMatch(/permission denied for function auth_user_id_by_email/);
    expect(await rejects(db.as("anon", "select public.auth_user_id_by_email('pessoa.f65@teste.naya')"))).toMatch(/permission denied for function auth_user_id_by_email/);
  });
});
