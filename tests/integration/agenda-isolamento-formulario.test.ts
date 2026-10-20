// O formulário "Novo agendamento" (createAppointment) grava com a sessão de quem está logado e envia contact_id,
// professional_id e offering_id vindos do navegador. Um valor adulterado, de outra empresa, tem de ser recusado pelo banco.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

const insert = "insert into appointments (client_id, contact_id, professional_id, offering_id, starts_at, ends_at, source) values ($1, $2, $3, $4, '2026-11-20 10:00-03', '2026-11-20 11:00-03', 'equipe')";

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "A");
  B = await company(db, "B");
}, 60000);
afterAll(async () => db?.close());

describe("Novo agendamento: a empresa do formulário confere com a dos dados escolhidos", () => {
  it("com os dados da própria empresa, a equipe agenda", async () => {
    const r = await db.as({ user: A.reception }, insert, [A.id, A.ids.contact, A.ids.professional, A.ids.offering]);
    expect(r.rowCount).toBe(1);
  });

  it("profissional de outra empresa é recusado", async () => {
    await rejects(db.as({ user: A.reception }, insert, [A.id, A.ids.contact, B.ids.professional, A.ids.offering]));
    await rejects(db.as({ user: A.owner }, insert, [A.id, A.ids.contact, B.ids.professional, null]));
  });

  it("serviço e contato de outra empresa também", async () => {
    await rejects(db.as({ user: A.reception }, insert, [A.id, A.ids.contact, A.ids.professional, B.ids.offering]));
    await rejects(db.as({ user: A.reception }, insert, [A.id, B.ids.contact, A.ids.professional, A.ids.offering]));
  });

  it("e não se agenda dentro da empresa vizinha", async () => {
    await rejects(db.as({ user: A.reception }, insert, [B.id, B.ids.contact, B.ids.professional, B.ids.offering]));
  });
});
