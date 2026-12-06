// Ritmo das respostas no WhatsApp por QR (decisão do dono de 06/12/2026): teto de respostas por minuto em cada número, contado no banco.
// reserve_reply_slot só o servidor usa; a empresa não lê nem grava a conta; uma empresa nunca usa o número de outra.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const reserve = async (c: Company, limit: number, channel = c.ids.channel) => (await db.query("select reserve_reply_slot($1, $2, $3) as ok", [c.id, channel, limit])).rows[0].ok as boolean;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "RA");
  B = await company(db, "RB");
  for (const c of [A, B]) await db.query("delete from reply_send_slots where client_id = $1", [c.id]); // as empresas de exemplo nascem com uma vez usada
}, 90000);
afterAll(async () => db?.close());

describe("reserve_reply_slot: teto por minuto em cada número", () => {
  it("dá a vez até o teto e recusa depois", async () => {
    expect(await reserve(A, 2)).toBe(true);
    expect(await reserve(A, 2)).toBe(true);
    expect(await reserve(A, 2)).toBe(false);
  });
  it("a vez de mais de 1 minuto atrás não conta, e a de mais de 10 minutos é apagada", async () => {
    await db.query("update reply_send_slots set created_at = now() - interval '2 minutes' where client_id = $1", [A.id]);
    expect(await reserve(A, 2)).toBe(true);
    await db.query("insert into reply_send_slots (client_id, channel_id, created_at) values ($1, $2, now() - interval '11 minutes')", [A.id, A.ids.channel]);
    await reserve(A, 100);
    expect(Number((await db.query("select count(*)::int as n from reply_send_slots where client_id = $1 and created_at < now() - interval '10 minutes'", [A.id])).rows[0].n)).toBe(0);
  });
  it("cada número conta separado: o teto de A não segura B", async () => {
    expect(await reserve(B, 1)).toBe(true);
    expect(await reserve(B, 1)).toBe(false);
    expect(await reserve(A, 100)).toBe(true);
  });
  it("número de outra empresa: recusa", async () => {
    expect(await rejects(db.query("select reserve_reply_slot($1, $2, 20)", [A.id, B.ids.channel]))).toMatch(/não encontrado/);
  });
});

describe("só o servidor mexe na conta", () => {
  it("o dono não lê, não grava e não chama a reserva", async () => {
    expect((await db.as({ user: A.owner }, "select 1 from reply_send_slots where client_id = $1", [A.id]).catch(() => ({ rows: [] }))).rows.length).toBe(0);
    expect(await rejects(db.as({ user: A.owner }, "insert into reply_send_slots (client_id, channel_id) values ($1, $2)", [A.id, A.ids.channel]))).toBeTruthy();
    expect(await rejects(db.as({ user: A.owner }, "select reserve_reply_slot($1, $2, 20)", [A.id, A.ids.channel]))).toBeTruthy();
  });
});
