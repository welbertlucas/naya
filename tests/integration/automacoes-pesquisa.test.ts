// Automação NPS que escolhe a pesquisa a enviar (automations.survey_id): só vale para o NPS, só para pesquisa da
// MESMA empresa, e apagar a pesquisa devolve a automação ao NPS Padrão. Mais o resumo de envios (automation_stats).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let manager: string;
let reception: string;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "PA");
  B = await company(db, "PB");
  manager = randomUUID();
  reception = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, 'gerente-pa@teste.naya'), ($2, 'recepcao-pa@teste.naya')", [manager, reception]);
  const role = async (name: string) => (await db.query("select id from roles where client_id = $1 and name = $2", [A.id, name])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Gerente'), ($1, $4, $5, 'Recepção')", [A.id, manager, await role("Gerente"), reception, await role("Recepção")]);
}, 60000);
afterAll(async () => db?.close());

const npsId = async (client: string) => String((await db.query("select id from automations where client_id = $1 and kind = 'nps' and managed", [client])).rows[0].id);
const newSurvey = async (client: string, name: string) => String((await db.query("insert into surveys (client_id, name, status) values ($1, $2, 'ativa') returning id", [client, name])).rows[0].id);

describe("automations.survey_id", () => {
  it("só o NPS pode escolher pesquisa", async () => {
    const s = await newSurvey(A.id, "Pós-atendimento");
    let error = "";
    try { await db.query("update automations set survey_id = $1 where client_id = $2 and kind = 'lembrete'", [s, A.id]); } catch (e) { error = (e as Error).message; }
    expect(error).toMatch(/automations_survey_so_no_nps|check constraint/i);
  });

  it("o NPS aceita uma pesquisa da própria empresa", async () => {
    const s = await newSurvey(A.id, "Pós-atendimento 2");
    await db.query("update automations set survey_id = $1 where id = $2", [s, await npsId(A.id)]);
    expect((await db.query("select survey_id from automations where id = $1", [await npsId(A.id)])).rows[0].survey_id).toBe(s);
    await db.query("update automations set survey_id = null where id = $1", [await npsId(A.id)]);
  });

  it("não aceita a pesquisa de OUTRA empresa", async () => {
    const outra = await newSurvey(B.id, "Da empresa B");
    let error = "";
    try { await db.query("update automations set survey_id = $1 where id = $2", [outra, await npsId(A.id)]); } catch (e) { error = (e as Error).message; }
    expect(error).toMatch(/foreign key|_tenant/i);
  });

  it("apagar a pesquisa devolve a automação ao NPS Padrão (survey_id vazio) e não apaga a automação", async () => {
    const s = await newSurvey(A.id, "Vai sumir");
    const id = await npsId(A.id);
    await db.query("update automations set survey_id = $1 where id = $2", [s, id]);
    await db.query("delete from surveys where id = $1", [s]);
    const row = (await db.query("select survey_id from automations where id = $1", [id])).rows;
    expect(row).toHaveLength(1);
    expect(row[0].survey_id).toBeNull();
  });

  it("Gerente (permissão automacoes) escolhe a pesquisa; Recepção não", async () => {
    const s = await newSurvey(A.id, "Para o gerente");
    const id = await npsId(A.id);
    const ok = await db.as({ user: manager }, "update automations set survey_id = $1 where id = $2 returning survey_id", [s, id]);
    expect(ok.rows).toHaveLength(1);
    const no = await db.as({ user: reception }, "update automations set survey_id = $1 where id = $2 returning survey_id", [s, id]);
    expect(no.rows).toHaveLength(0);
  });
});

describe("automation_stats", () => {
  it("conta os envios por situação, só da empresa pedida e só depois da data", async () => {
    const id = await npsId(A.id);
    const contact = A.ids.contact;
    const run = (status: string, ago: string, tag: string) => db.query(
      `insert into automation_runs (client_id, automation_id, contact_id, step, due_at, status, created_at)
       values ($1, $2, $3, $4, now(), $5, now() - $6::interval)`, [A.id, id, contact, tag.length, status, ago]);
    await run("enviado", "1 day", "a"); await run("enviado", "2 days", "bb"); await run("pulado", "3 days", "ccc"); await run("falhou", "60 days", "dddd");
    const stats = (await db.query("select status, n::int as n from automation_stats($1, now() - interval '30 days') where automation_id = $2 order by status", [A.id, id])).rows;
    expect(stats).toEqual([{ status: "enviado", n: 2 }, { status: "pulado", n: 1 }]);
    const other = (await db.query("select * from automation_stats($1, now() - interval '30 days') where automation_id = $2", [B.id, id])).rows;
    expect(other).toHaveLength(0);
  });
});
