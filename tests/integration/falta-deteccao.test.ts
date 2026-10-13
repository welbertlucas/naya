// Trigger de appointments que cria/atualiza/cancela a tarefa de detecção de falta — a parte que é regra de
// banco de verdade (trigger, upsert, isolamento), testada aqui contra um Postgres de verdade. O comportamento
// de processFaltaDeteccao (a transição em si, o reengajamento) está em tests/unit/falta-deteccao.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "W");
  B = await company(db, "X");
}, 60000);
afterAll(async () => db?.close());

const createAppt = async (client: string, contact: string, status = "marcado", startsAt = "2026-12-01 10:00-03", endsAt = "2026-12-01 11:00-03") =>
  String((await db.query(
    "insert into appointments (client_id, contact_id, starts_at, ends_at, status) values ($1, $2, $3, $4, $5) returning id",
    [client, contact, startsAt, endsAt, status],
  )).rows[0].id);

// Agora que o lembrete também cria sua própria linha step=0 pro mesmo appointment (automation_id diferente),
// toda consulta aqui precisa escolher a automação de detecção de falta especificamente.
const taskFor = async (client: string, appointment: string) =>
  (await db.query(
    `select ar.id, ar.status, ar.due_at from automation_runs ar join automations au on au.id = ar.automation_id
     where ar.client_id = $1 and ar.appointment_id = $2 and ar.step = 0 and au.kind = 'falta_deteccao'`,
    [client, appointment],
  )).rows;

describe("Trigger de detecção de falta em appointments", () => {
  it("toda empresa já nasce com a automação de sistema (sozinha, sempre ligada)", async () => {
    const rows = await db.query("select kind, active from automations where client_id = $1 and kind = 'falta_deteccao'", [A.id]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].active).toBe(true);
  });

  it("criar um agendamento 'marcado' cria exatamente uma tarefa, vencendo 30 min depois do ends_at", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    const check = await db.query(
      `select ar.status, (ar.due_at = a.ends_at + interval '30 minutes') as certo
       from automation_runs ar join appointments a on a.id = ar.appointment_id join automations au on au.id = ar.automation_id
       where ar.client_id = $1 and ar.appointment_id = $2 and ar.step = 0 and au.kind = 'falta_deteccao'`,
      [A.id, appt],
    );
    expect(check.rows).toHaveLength(1);
    expect(check.rows[0].status).toBe("agendado");
    expect(check.rows[0].certo).toBe(true);
  });

  it("remarcar atualiza a MESMA tarefa (novo due_at), nunca cria outra", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    const before = await taskFor(A.id, appt);
    await db.query("select public.change_appointment($1, null, '2026-12-02 15:00-03')", [appt]);
    const after = await taskFor(A.id, appt);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before[0].id); // mesma linha
    expect(new Date(after[0].due_at as string).getTime()).toBeGreaterThan(new Date(before[0].due_at as string).getTime());
  });

  it("várias remarcações seguidas nunca criam duplicata", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    for (const d of ["2026-12-03 10:00-03", "2026-12-04 11:00-03", "2026-12-05 09:00-03"]) {
      await db.query("select public.change_appointment($1, null, $2)", [appt, d]);
    }
    const rows = await taskFor(A.id, appt);
    expect(rows).toHaveLength(1);
  });

  it("cancelar o agendamento cancela a tarefa de detecção pendente", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    await db.query("select public.change_appointment($1, 'cancelado')", [appt]);
    const rows = await taskFor(A.id, appt);
    expect(rows[0].status).toBe("cancelado");
  });

  it("marcar compareceu cancela a tarefa de detecção pendente", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    await db.query("select public.change_appointment($1, 'compareceu')", [appt]);
    const rows = await taskFor(A.id, appt);
    expect(rows[0].status).toBe("cancelado");
  });

  it("remarcar um agendamento cancelado reabre a tarefa pro novo horário (change_appointment já reabre o status sozinho)", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    await db.query("select public.change_appointment($1, 'cancelado')", [appt]);
    expect((await taskFor(A.id, appt))[0].status).toBe("cancelado");
    await db.query("select public.change_appointment($1, null, '2026-12-10 10:00-03')", [appt]);
    const rows = await taskFor(A.id, appt);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("agendado");
  });

  it("remarcar pro futuro: o due_at reflete o novo horário, e a tarefa não fica elegível antes dele", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    // 45 dias à frente do relógio (F28: data fixa deixaria de ser "bem no futuro" com o calendário andando).
    await db.query("select public.change_appointment($1, null, $2)", [appt, new Date(Date.now() + 1000 * 60 * 60 * 24 * 45).toISOString()]);
    const [task] = await taskFor(A.id, appt);
    expect(new Date(task.due_at as string).getTime()).toBeGreaterThan(Date.now() + 1000 * 60 * 60 * 24 * 30); // bem no futuro
    const claimed = await db.query("select id from claim_automation_runs(50)");
    expect(claimed.rows.map((r) => r.id)).not.toContain(task.id);
  });

  it("agendamento já vencido (ends_at no passado) fica elegível pro motor pegar imediatamente", async () => {
    const appt = await createAppt(A.id, A.ids.contact, "marcado", "2020-01-01 10:00-03", "2020-01-01 11:00-03");
    const [task] = await taskFor(A.id, appt);
    const claimed = await db.query("select id from claim_automation_runs(50)");
    expect(claimed.rows.map((r) => r.id)).toContain(task.id);
  });

  it("isolamento: cancelar o agendamento de uma empresa nunca toca a tarefa de outra", async () => {
    const apptA = await createAppt(A.id, A.ids.contact);
    const apptB = await createAppt(B.id, B.ids.contact);
    await db.query("select public.change_appointment($1, 'cancelado')", [apptA]);
    expect((await taskFor(A.id, apptA))[0].status).toBe("cancelado");
    expect((await taskFor(B.id, apptB))[0].status).toBe("agendado"); // intacta
  });

  it("isolamento: a tarefa de detecção sempre carrega o client_id certo, nunca o de outra empresa", async () => {
    const apptA = await createAppt(A.id, A.ids.contact);
    const apptB = await createAppt(B.id, B.ids.contact);
    const rowsA = await db.query("select client_id from automation_runs where appointment_id = $1", [apptA]);
    const rowsB = await db.query("select client_id from automation_runs where appointment_id = $1", [apptB]);
    expect(rowsA.rows[0].client_id).toBe(A.id);
    expect(rowsB.rows[0].client_id).toBe(B.id);
  });
});
