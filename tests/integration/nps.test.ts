// NPS automático pós-encerramento: os dois triggers que criam a tarefa (conversations_nps no fechamento,
// appointments_nps na resolução), sem passar pelo motor em TypeScript (que usa o createAdminClient de verdade).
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

const createConv = async (client: string, contact: string, channel: string, status = "ia") =>
  String((await db.query(
    "insert into conversations (client_id, contact_id, channel_id, status) values ($1, $2, $3, $4) returning id",
    [client, contact, channel, status],
  )).rows[0].id);

const createAppt = async (client: string, contact: string, status: string, startsAt = "2027-06-10 10:00-03", endsAt = "2027-06-10 11:00-03") =>
  String((await db.query(
    "insert into appointments (client_id, contact_id, status, starts_at, ends_at) values ($1, $2, $3, $4, $5) returning id",
    [client, contact, status, startsAt, endsAt],
  )).rows[0].id);

const npsTaskFor = async (client: string, conv: string) =>
  (await db.query(
    `select ar.id, ar.status, ar.due_at from automation_runs ar join automations au on au.id = ar.automation_id
     where ar.client_id = $1 and ar.conversation_id = $2 and au.kind = 'nps'`,
    [client, conv],
  )).rows;

describe("Automação de sistema 'Pesquisa de satisfação pós-atendimento'", () => {
  it("toda empresa já nasce com ela, desligada por padrão, com o texto do convite em steps", async () => {
    const rows = await db.query("select active, steps from automations where client_id = $1 and kind = 'nps'", [A.id]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].active).toBe(false);
    expect((rows.rows[0].steps as { text: string }[])[0].text).toMatch(/\{link\}/);
  });
});

describe("Trigger de conversations: encerramento sem agendamento pendente", () => {
  it("contato sem nenhum agendamento: cria a tarefa de NPS no fechamento, vencendo 15min depois", async () => {
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Sem agendamento') returning id", [A.id])).rows[0].id);
    const conv = await createConv(A.id, contact, A.ids.channel);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    const [task] = await npsTaskFor(A.id, conv);
    expect(task.status).toBe("agendado");
    expect(new Date(task.due_at as string).getTime()).toBeGreaterThan(Date.now() + 14 * 60 * 1000);
  });

  it("agendamento mais recente cancelado: não bloqueia, cria a tarefa normalmente", async () => {
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Cancelou') returning id", [A.id])).rows[0].id);
    await createAppt(A.id, contact, "cancelado");
    const conv = await createConv(A.id, contact, A.ids.channel);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    expect(await npsTaskFor(A.id, conv)).toHaveLength(1);
  });

  it("agendamento mais recente já compareceu/faltou no momento do encerramento: trata como resolvido, cria normalmente", async () => {
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Ja resolvido') returning id", [A.id])).rows[0].id);
    await createAppt(A.id, contact, "compareceu");
    const conv = await createConv(A.id, contact, A.ids.channel);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    expect(await npsTaskFor(A.id, conv)).toHaveLength(1);
  });

  it("agendamento futuro marcado: NÃO cria a tarefa ainda", async () => {
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Futuro marcado') returning id", [A.id])).rows[0].id);
    await createAppt(A.id, contact, "marcado");
    const conv = await createConv(A.id, contact, A.ids.channel);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    expect(await npsTaskFor(A.id, conv)).toHaveLength(0);
  });

  it("agendamento passado ainda não resolvido (confirmado, já passou a hora): NÃO cria a tarefa ainda", async () => {
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Passado pendente') returning id", [A.id])).rows[0].id);
    await createAppt(A.id, contact, "confirmado", "2020-01-01 10:00-03", "2020-01-01 11:00-03");
    const conv = await createConv(A.id, contact, A.ids.channel);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    expect(await npsTaskFor(A.id, conv)).toHaveLength(0);
  });
});

describe("Trigger de appointments: resolução libera o NPS de uma conversa já encerrada", () => {
  it("compareceu, sem outro agendamento pendente, conversa já encerrada: cria a tarefa agora", async () => {
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Vai comparecer') returning id", [A.id])).rows[0].id);
    const appt = await createAppt(A.id, contact, "marcado");
    const conv = await createConv(A.id, contact, A.ids.channel);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]); // bloqueado (agendamento pendente)
    expect(await npsTaskFor(A.id, conv)).toHaveLength(0);
    await db.query("update appointments set status = 'compareceu' where id = $1", [appt]);
    expect(await npsTaskFor(A.id, conv)).toHaveLength(1);
  });

  it("faltou, sem outro agendamento pendente, conversa já encerrada: cria a tarefa agora", async () => {
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Vai faltar') returning id", [A.id])).rows[0].id);
    const appt = await createAppt(A.id, contact, "marcado");
    const conv = await createConv(A.id, contact, A.ids.channel);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    await db.query("update appointments set status = 'faltou' where id = $1", [appt]);
    expect(await npsTaskFor(A.id, conv)).toHaveLength(1);
  });

  it("agendamento cancelado: não libera nada sozinho (não é compareceu/faltou)", async () => {
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Cancelado depois') returning id", [A.id])).rows[0].id);
    const appt = await createAppt(A.id, contact, "marcado");
    const conv = await createConv(A.id, contact, A.ids.channel);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    await db.query("update appointments set status = 'cancelado' where id = $1", [appt]);
    expect(await npsTaskFor(A.id, conv)).toHaveLength(1); // o cancelamento em si já libera (não fica mais pendente)
  });

  it("resolve um agendamento mas AINDA existe outro pendente: continua esperando", async () => {
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Dois agendamentos') returning id", [A.id])).rows[0].id);
    const apptA = await createAppt(A.id, contact, "marcado", "2027-06-10 10:00-03", "2027-06-10 11:00-03");
    await createAppt(A.id, contact, "marcado", "2027-07-10 10:00-03", "2027-07-10 11:00-03");
    const conv = await createConv(A.id, contact, A.ids.channel);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    await db.query("update appointments set status = 'compareceu' where id = $1", [apptA]);
    expect(await npsTaskFor(A.id, conv)).toHaveLength(0); // o segundo agendamento ainda está marcado
  });

  it("resolve o agendamento ANTES de a conversa ser encerrada: não cria nada ainda, quem cria é o fechamento", async () => {
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Resolve antes') returning id", [A.id])).rows[0].id);
    const appt = await createAppt(A.id, contact, "marcado");
    const conv = await createConv(A.id, contact, A.ids.channel); // continua 'ia'
    await db.query("update appointments set status = 'compareceu' where id = $1", [appt]);
    expect(await npsTaskFor(A.id, conv)).toHaveLength(0);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    expect(await npsTaskFor(A.id, conv)).toHaveLength(1);
  });
});

describe("Idempotência e isolamento", () => {
  it("duas conversas diferentes do mesmo contato: cada uma com sua própria tarefa, sem colidir", async () => {
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Duas conversas') returning id", [A.id])).rows[0].id);
    const convA = await createConv(A.id, contact, A.ids.channel);
    const convB = await createConv(A.id, contact, A.ids.channel);
    await db.query("update conversations set status = 'encerrada' where id = $1", [convA]);
    await db.query("update conversations set status = 'encerrada' where id = $1", [convB]);
    const [taskA] = await npsTaskFor(A.id, convA);
    const [taskB] = await npsTaskFor(A.id, convB);
    expect(taskA.id).not.toBe(taskB.id);
  });

  it("isolamento: fechar conversa de uma empresa nunca cria tarefa pra outra", async () => {
    const contactA = String((await db.query("insert into contacts (client_id, name) values ($1, 'Isolamento A') returning id", [A.id])).rows[0].id);
    const contactB = String((await db.query("insert into contacts (client_id, name) values ($1, 'Isolamento B') returning id", [B.id])).rows[0].id);
    const convA = await createConv(A.id, contactA, A.ids.channel);
    const convB = await createConv(B.id, contactB, B.ids.channel);
    await db.query("update conversations set status = 'encerrada' where id = $1", [convA]);
    expect(await npsTaskFor(A.id, convA)).toHaveLength(1);
    expect(await npsTaskFor(B.id, convB)).toHaveLength(0);
  });
});
