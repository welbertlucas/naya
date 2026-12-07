// Reivindicação atômica de tarefas vencidas (claim_automation_runs): a parte que é regra de banco de verdade,
// não lógica de código — por isso testada aqui contra um Postgres de verdade, como em pending-actions.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "U");
}, 60000);
afterAll(async () => db?.close());

const automation = async (name: string) =>
  String((await db.query("insert into automations (client_id, kind, name, active) values ($1, 'lembrete', $2, true) returning id", [A.id, name])).rows[0].id);

describe("Reivindicação atômica de tarefas vencidas (claim_automation_runs)", () => {
  it("pega só o que já venceu, marca como processando, e não deixa pegar a mesma linha de novo", async () => {
    const auto = await automation("Vencida");
    const due = String((await db.query(
      "insert into automation_runs (client_id, automation_id, contact_id, step, due_at) values ($1, $2, $3, 0, now() - interval '50 years') returning id", // a mais antiga da fila: o lote de 10 a pega mesmo com tarefas vencidas de outros testes no banco compartilhado
      [A.id, auto, A.ids.contact],
    )).rows[0].id);
    const future = String((await db.query(
      "insert into automation_runs (client_id, automation_id, contact_id, step, due_at) values ($1, $2, $3, 1, now() + interval '1 hour') returning id",
      [A.id, auto, A.ids.contact],
    )).rows[0].id);

    const first = await db.query("select id, status from claim_automation_runs(10)");
    const ids = first.rows.map((r) => r.id);
    expect(ids).toContain(due);
    expect(ids).not.toContain(future); // ainda não venceu
    expect(first.rows.find((r) => r.id === due)?.status).toBe("processando");

    const second = await db.query("select id from claim_automation_runs(10)");
    expect(second.rows.map((r) => r.id)).not.toContain(due); // já não está mais "agendado"
  });

  it("uma reivindicação presa há mais de 10 minutos (o worker morreu no meio) volta a ficar disponível", async () => {
    const auto = await automation("Presa");
    const stuck = String((await db.query(
      `insert into automation_runs (client_id, automation_id, contact_id, step, due_at, status, claimed_at)
       values ($1, $2, $3, 0, now() - interval '50 years', 'processando', now() - interval '11 minutes') returning id`, // a mais antiga da fila (ver acima)
      [A.id, auto, A.ids.contact],
    )).rows[0].id);
    const recent = String((await db.query(
      `insert into automation_runs (client_id, automation_id, contact_id, step, due_at, status, claimed_at)
       values ($1, $2, $3, 1, now() - interval '1 hour', 'processando', now() - interval '2 minutes') returning id`,
      [A.id, auto, A.ids.contact],
    )).rows[0].id);

    const claimed = await db.query("select id from claim_automation_runs(10)");
    const ids = claimed.rows.map((r) => r.id);
    expect(ids).toContain(stuck); // presa há mais de 10 min: reivindicada de novo
    expect(ids).not.toContain(recent); // ainda dentro dos 10 min: outro worker pode estar com ela de verdade
  });

  it("um agendamento cancelado ou já enviado nunca é reivindicado, mesmo vencido", async () => {
    const auto = await automation("Encerrada");
    const done = String((await db.query(
      "insert into automation_runs (client_id, automation_id, contact_id, due_at, status, sent_at) values ($1, $2, $3, now() - interval '1 minute', 'enviado', now()) returning id",
      [A.id, auto, A.ids.contact],
    )).rows[0].id);
    const claimed = await db.query("select id from claim_automation_runs(10)");
    expect(claimed.rows.map((r) => r.id)).not.toContain(done);
  });
});
