// Trigger de appointments que cria/atualiza/cancela a tarefa de lembrete — a parte que é regra de banco de
// verdade, testada aqui contra um Postgres de verdade. O comportamento de processMessage (reconferência do
// agendamento, horário permitido, envio) está em tests/unit/lembrete.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "Y");
  B = await company(db, "Z");
}, 60000);
afterAll(async () => db?.close());

// O gatilho só cria o lembrete quando starts_at > now() do banco (relógio real). Datas fixas "no futuro" viram passado com o
// tempo (este teste quebraria em 01/12/2026), então os horários futuros são calculados a partir de agora: sempre N dias à frente.
const DAY_MS = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();

const createAppt = async (client: string, contact: string, status = "marcado", startsAt = inDays(30), endsAt = inDays(30 + 1 / 24)) =>
  String((await db.query(
    "insert into appointments (client_id, contact_id, starts_at, ends_at, status) values ($1, $2, $3, $4, $5) returning id",
    [client, contact, startsAt, endsAt, status],
  )).rows[0].id);

const taskFor = async (client: string, appointment: string) =>
  (await db.query(
    `select ar.id, ar.status, ar.due_at from automation_runs ar join automations au on au.id = ar.automation_id
     where ar.client_id = $1 and ar.appointment_id = $2 and ar.step = 0 and au.kind = 'lembrete'`,
    [client, appointment],
  )).rows;

describe("Trigger de lembrete em appointments", () => {
  it("toda empresa já nasce com a automação 'Lembrete 2h antes', desligada por padrão", async () => {
    const rows = await db.query("select kind, active, steps from automations where client_id = $1 and kind = 'lembrete'", [A.id]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].active).toBe(false);
    expect(rows.rows[0].steps).toHaveLength(1);
  });

  it("criar um agendamento 'marcado' no futuro cria exatamente uma tarefa, vencendo 2h antes do starts_at", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    const check = await db.query(
      `select ar.status, (ar.due_at = a.starts_at - interval '2 hours') as certo
       from automation_runs ar join appointments a on a.id = ar.appointment_id join automations au on au.id = ar.automation_id
       where ar.client_id = $1 and ar.appointment_id = $2 and ar.step = 0 and au.kind = 'lembrete'`,
      [A.id, appt],
    );
    expect(check.rows).toHaveLength(1);
    expect(check.rows[0].status).toBe("agendado");
    expect(check.rows[0].certo).toBe(true);
  });

  it("agendamento já no passado (ex.: importado) não gera tarefa de lembrete", async () => {
    const appt = await createAppt(A.id, A.ids.contact, "marcado", "2020-01-01 10:00-03", "2020-01-01 11:00-03");
    const rows = await taskFor(A.id, appt);
    expect(rows).toHaveLength(0);
  });

  it("remarcar atualiza a MESMA tarefa (novo due_at), nunca cria outra", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    const before = await taskFor(A.id, appt);
    await db.query("select public.change_appointment($1, null, $2)", [appt, inDays(31)]);
    const after = await taskFor(A.id, appt);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before[0].id);
    expect(after[0].due_at).not.toBe(before[0].due_at);
  });

  it("várias remarcações seguidas nunca criam duplicata", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    for (const d of [inDays(32), inDays(33), inDays(34)]) {
      await db.query("select public.change_appointment($1, null, $2)", [appt, d]);
    }
    const rows = await taskFor(A.id, appt);
    expect(rows).toHaveLength(1);
  });

  it("cancelar o agendamento cancela a tarefa de lembrete pendente", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    await db.query("select public.change_appointment($1, 'cancelado')", [appt]);
    expect((await taskFor(A.id, appt))[0].status).toBe("cancelado");
  });

  it("marcar compareceu cancela a tarefa de lembrete pendente", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    await db.query("select public.change_appointment($1, 'compareceu')", [appt]);
    expect((await taskFor(A.id, appt))[0].status).toBe("cancelado");
  });

  it("status muda de marcado para confirmado SEM remarcar: não reabre nem reenvia uma tarefa já concluída (enviado)", async () => {
    const appt = await createAppt(A.id, A.ids.contact);
    const [task] = await taskFor(A.id, appt);
    // Simula que o lembrete já foi processado e mandado de verdade.
    await db.query("update automation_runs set status = 'enviado', sent_at = now() where id = $1", [task.id]);
    await db.query("select public.change_appointment($1, 'confirmado')", [appt]); // mesmo horário, só confirma
    const after = await taskFor(A.id, appt);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(task.id);
    expect(after[0].status).toBe("enviado"); // continua enviado — não foi resetado
  });

  it("isolamento: cancelar o agendamento de uma empresa nunca toca a tarefa de outra", async () => {
    const apptA = await createAppt(A.id, A.ids.contact);
    const apptB = await createAppt(B.id, B.ids.contact);
    await db.query("select public.change_appointment($1, 'cancelado')", [apptA]);
    expect((await taskFor(A.id, apptA))[0].status).toBe("cancelado");
    expect((await taskFor(B.id, apptB))[0].status).toBe("agendado");
  });
});
