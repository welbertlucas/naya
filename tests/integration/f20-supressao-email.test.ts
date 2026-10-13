// F20: o que o webhook do Resend faz no banco (a mesma instrução da rota, com o ilike e o escape do endereço) e o efeito
// sobre o E-mail Marketing. Contra um Postgres de verdade.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emailIneligibleReason } from "@/lib/email-marketing-rules";
import { likeExact } from "@/lib/resend-webhook";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
beforeAll(async () => {
  db = await openDb();
  A = await company(db, "F20A");
  B = await company(db, "F20B");
}, 60000);
afterAll(async () => db?.close());

const add = async (c: Company, email: string, optedOut: string | null = null) =>
  String((await db.query("insert into contacts (client_id, name, email, email_opted_out_at) values ($1, 'C', $2, $3) returning id", [c.id, email, optedOut])).rows[0].id);
const suppress = (email: string, at = "2026-10-14T12:00:00Z") =>
  db.query("update contacts set email_opted_out_at = $1 where email ilike $2 and email_opted_out_at is null", [at, likeExact(email)]);
const state = async (id: string) => (await db.query("select email_opted_out_at, opted_out_at from contacts where id = $1", [id])).rows[0];

describe("Supressão por bounce e spam (F20)", () => {
  it("marca o endereço em todas as empresas, sem diferenciar maiúsculas, e não toca em outros", async () => {
    const a = await add(A, "Carla.Bounce@Exemplo.com");
    const b = await add(B, "carla.bounce@exemplo.com");
    const outro = await add(A, "outra.pessoa@exemplo.com");
    await suppress("carla.bounce@exemplo.com");
    expect((await state(a)).email_opted_out_at).not.toBeNull();
    expect((await state(b)).email_opted_out_at).not.toBeNull();
    expect((await state(outro)).email_opted_out_at).toBeNull();
  });
  it("'_' e '%' no endereço não viram curinga", async () => {
    const real = await add(A, "a_b@exemplo.com");
    const parecido = await add(A, "axb@exemplo.com");
    await suppress("a_b@exemplo.com");
    expect((await state(real)).email_opted_out_at).not.toBeNull();
    expect((await state(parecido)).email_opted_out_at).toBeNull();
  });
  it("repetir o evento não muda a data original, e o 'sair' do chat não é tocado", async () => {
    const id = await add(A, "repetido@exemplo.com");
    await suppress("repetido@exemplo.com", "2026-10-14T12:00:00Z");
    const first = (await state(id)).email_opted_out_at;
    await suppress("repetido@exemplo.com", "2026-10-20T12:00:00Z");
    expect((await state(id)).email_opted_out_at).toEqual(first);
    expect((await state(id)).opted_out_at).toBeNull();
  });
  it("o contato suprimido deixa de ser elegível ao E-mail Marketing", async () => {
    const id = await add(A, "inelegivel@exemplo.com");
    const before = (await db.query("select email, opted_out_at, email_opted_out_at from contacts where id = $1", [id])).rows[0] as { email: string; opted_out_at: string | null; email_opted_out_at: string | null };
    expect(emailIneligibleReason(before)).toBeNull();
    await suppress("inelegivel@exemplo.com");
    const after = (await db.query("select email, opted_out_at, email_opted_out_at from contacts where id = $1", [id])).rows[0] as typeof before;
    expect(emailIneligibleReason({ ...after, email_opted_out_at: String(after.email_opted_out_at) })).toMatch(/descadastrado/i);
  });
});
