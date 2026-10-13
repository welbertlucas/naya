// Trigger de appointments que cria/atualiza/cancela a tarefa de confirmação — mesmo padrão do lembrete, com a
// diferença do due_at (-24h) e da regra de não criar quando o agendamento já tem menos de 24h de antecedência.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDaysISO } from "@/lib/csv";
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

const createAppt = async (client: string, contact: string, status: string, startsAt: string, endsAt: string) =>
  String((await db.query(
    "insert into appointments (client_id, contact_id, starts_at, ends_at, status) values ($1, $2, $3, $4, $5) returning id",
    [client, contact, startsAt, endsAt, status],
  )).rows[0].id);

const taskFor = async (client: string, appointment: string) =>
  (await db.query(
    `select ar.id, ar.status, ar.due_at from automation_runs ar join automations au on au.id = ar.automation_id
     where ar.client_id = $1 and ar.appointment_id = $2 and ar.step = 0 and au.kind = 'confirmacao'`,
    [client, appointment],
  )).rows;

// Datas bem no futuro (mais de 24h de qualquer "agora" real), pra não depender da hora em que a suíte roda.
// Calculadas a partir do relógio (F28): uma data fixa deixa de ser "bem no futuro" quando o calendário anda.
const FAR_FUTURE_STARTS = `${addDaysISO(200)} 10:00-03`;
const FAR_FUTURE_ENDS = `${addDaysISO(200)} 11:00-03`;
const RESCHEDULED_STARTS = `${addDaysISO(205)} 15:00-03`;

describe("Trigger de confirmação em appointments", () => {
  it("toda empresa já nasce com a automação 'Confirmação 24h antes', desligada por padrão", async () => {
    const rows = await db.query("select kind, active, steps from automations where client_id = $1 and kind = 'confirmacao'", [A.id]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].active).toBe(false);
    expect(rows.rows[0].steps).toHaveLength(1);
  });

  it("criar um agendamento 'marcado' com mais de 24h de antecedência cria exatamente uma tarefa, vencendo 24h antes", async () => {
    const appt = await createAppt(A.id, A.ids.contact, "marcado", FAR_FUTURE_STARTS, FAR_FUTURE_ENDS);
    const check = await db.query(
      `select ar.status, (ar.due_at = a.starts_at - interval '24 hours') as certo
       from automation_runs ar join appointments a on a.id = ar.appointment_id join automations au on au.id = ar.automation_id
       where ar.client_id = $1 and ar.appointment_id = $2 and ar.step = 0 and au.kind = 'confirmacao'`,
      [A.id, appt],
    );
    expect(check.rows).toHaveLength(1);
    expect(check.rows[0].status).toBe("agendado");
    expect(check.rows[0].certo).toBe(true);
  });

  it("agendamento com MENOS de 24h de antecedência: não cria tarefa de confirmação nenhuma", async () => {
    const soon = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(); // daqui a 2h
    const end = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
    const appt = await createAppt(A.id, A.ids.contact, "marcado", soon, end);
    const rows = await taskFor(A.id, appt);
    expect(rows).toHaveLength(0);
  });

  it("remarcação ANTES do envio: atualiza a mesma tarefa pro novo horário, nunca duplica", async () => {
    const appt = await createAppt(A.id, A.ids.contact, "marcado", FAR_FUTURE_STARTS, FAR_FUTURE_ENDS);
    const before = await taskFor(A.id, appt);
    await db.query("select public.change_appointment($1, null, $2)", [appt, RESCHEDULED_STARTS]);
    const after = await taskFor(A.id, appt);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before[0].id);
    expect(after[0].due_at).not.toBe(before[0].due_at);
  });

  it("remarcação DEPOIS do envio (tarefa já concluída): não recria nem reabre outra pergunta", async () => {
    const appt = await createAppt(A.id, A.ids.contact, "marcado", FAR_FUTURE_STARTS, FAR_FUTURE_ENDS);
    const [task] = await taskFor(A.id, appt);
    await db.query("update automation_runs set status = 'enviado', sent_at = now() where id = $1", [task.id]);
    await db.query("select public.change_appointment($1, 'confirmado')", [appt]); // mesmo horário, só confirma
    const after = await taskFor(A.id, appt);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(task.id);
    expect(after[0].status).toBe("enviado"); // não foi resetada
  });

  it("cancelar o agendamento cancela a tarefa de confirmação pendente", async () => {
    const appt = await createAppt(A.id, A.ids.contact, "marcado", FAR_FUTURE_STARTS, FAR_FUTURE_ENDS);
    await db.query("select public.change_appointment($1, 'cancelado')", [appt]);
    expect((await taskFor(A.id, appt))[0].status).toBe("cancelado");
  });

  it("isolamento: cancelar o agendamento de uma empresa nunca toca a tarefa de outra", async () => {
    const apptA = await createAppt(A.id, A.ids.contact, "marcado", FAR_FUTURE_STARTS, FAR_FUTURE_ENDS);
    const apptB = await createAppt(B.id, B.ids.contact, "marcado", FAR_FUTURE_STARTS, FAR_FUTURE_ENDS);
    await db.query("select public.change_appointment($1, 'cancelado')", [apptA]);
    expect((await taskFor(A.id, apptA))[0].status).toBe("cancelado");
    expect((await taskFor(B.id, apptB))[0].status).toBe("agendado");
  });
});
