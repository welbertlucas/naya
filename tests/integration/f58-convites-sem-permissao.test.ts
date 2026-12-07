// F58: convites (tabela invites) e cadastro de pessoas (members) só para quem tem a permissão "equipe" da própria empresa.
// Recepção (sem "equipe") e o dono de outra empresa não leem, não criam, não desativam convites nem cadastram pessoas.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let roleA: string;
let invite: string;
const newUser = "00000000-0000-4000-8000-0000000f5801";

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "CA");
  B = await company(db, "CB");
  roleA = String((await db.query("select id from roles where client_id = $1 and not is_owner order by name limit 1", [A.id])).rows[0].id);
  invite = String((await db.query("insert into invites (client_id, role_id, email, label, max_uses, expires_at) values ($1, $2, 'convidada@teste.naya', 'Convidada', 1, now() + interval '7 days') returning id", [A.id, roleA])).rows[0].id);
  await db.query("insert into auth.users (id, email) values ($1, 'nova.f58@teste.naya') on conflict (id) do nothing", [newUser]);
}, 90000);
afterAll(async () => db?.close());

const insertInvite = (who: string, client: string) => db.as({ user: who }, "insert into invites (client_id, role_id, email, label, max_uses, expires_at) values ($1, $2, 'x@teste.naya', 'x', 1, now() + interval '1 day')", [client, roleA]);

describe("F58: convites sem a permissão 'equipe'", () => {
  it("recepção não vê, não cria e não desativa convites da própria empresa", async () => {
    expect((await db.as({ user: A.reception }, "select id from invites where client_id = $1", [A.id])).rows).toHaveLength(0);
    await rejects(insertInvite(A.reception, A.id));
    expect((await db.as({ user: A.reception }, "update invites set active = false where id = $1", [invite])).rowCount).toBe(0);
  });
  it("dono de outra empresa também não", async () => {
    expect((await db.as({ user: B.owner }, "select id from invites where client_id = $1", [A.id])).rows).toHaveLength(0);
    await rejects(insertInvite(B.owner, A.id));
    expect((await db.as({ user: B.owner }, "update invites set active = false where id = $1", [invite])).rowCount).toBe(0);
  });
  it("recepção e dono de outra empresa não cadastram pessoas na empresa", async () => {
    for (const who of [A.reception, B.owner]) await rejects(db.as({ user: who }, "insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Nova')", [A.id, newUser, roleA]));
  });
  it("o dono da empresa vê, cria e desativa (controle: a regra não trava todo mundo)", async () => {
    expect((await db.as({ user: A.owner }, "select id from invites where id = $1", [invite])).rows).toHaveLength(1);
    expect((await insertInvite(A.owner, A.id)).rowCount).toBe(1);
    expect((await db.as({ user: A.owner }, "update invites set active = false where id = $1", [invite])).rowCount).toBe(1);
  });
});
