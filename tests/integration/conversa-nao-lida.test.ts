// "Marcar como não lida": a coluna unread_at e as regras de acesso de conversations (perfil com "conversas" altera; outra empresa não).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "AA");
  B = await company(db, "BB");
}, 60000);
afterAll(async () => db?.close());

const unread = async (id: string) => (await db.query("select unread_at from conversations where id = $1", [id])).rows[0].unread_at;

describe("conversations.unread_at", () => {
  it("começa nula (lida)", async () => {
    expect(await unread(A.ids.conversation)).toBeNull();
  });
  // db.as desfaz tudo no fim: o valor novo é conferido pelo returning, na mesma transação.
  it("quem tem a permissão conversas marca e desmarca", async () => {
    const mark = await db.as({ user: A.reception }, "update conversations set unread_at = now() where id = $1 and client_id = $2 returning unread_at", [A.ids.conversation, A.id]);
    expect(mark.rowCount).toBe(1);
    expect(mark.rows[0].unread_at).not.toBeNull();
    const clear = await db.as({ user: A.reception }, "update conversations set unread_at = null where id = $1 and client_id = $2 returning unread_at", [A.ids.conversation, A.id]);
    expect(clear.rowCount).toBe(1);
    expect(clear.rows[0].unread_at).toBeNull();
  });
  it("outra empresa não consegue alterar (0 linhas)", async () => {
    const r = await db.as({ user: B.owner }, "update conversations set unread_at = now() where id = $1 returning id", [A.ids.conversation]);
    expect(r.rowCount).toBe(0);
    expect(await unread(A.ids.conversation)).toBeNull();
  });
  it("marcar não mexe no atendimento (status e responsável)", async () => {
    const before = (await db.query("select status, assignee from conversations where id = $1", [A.ids.conversation])).rows[0];
    await db.query("update conversations set unread_at = now() where id = $1", [A.ids.conversation]);
    expect((await db.query("select status, assignee from conversations where id = $1", [A.ids.conversation])).rows[0]).toEqual(before);
  });
});
