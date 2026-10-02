// Endurecimento das automações de sistema: (1) a sessão não cria mais linhas de tipo de sistema; (2) mesmo que
// exista uma linha "duplicada" não-managed (criada antes da correção), os gatilhos só ligam tarefas à linha de
// sistema (managed). Testado nos gatilhos de verdade, contra um Postgres de verdade.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let manager: string;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "EN");
  manager = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, 'gerente-en@teste.naya')", [manager]);
  const roleId = (await db.query("select id from roles where client_id = $1 and name = 'Gerente'", [A.id])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Gerente')", [A.id, manager, roleId]);
}, 60000);
afterAll(async () => db?.close());

const SYSTEM_KINDS = ["falta_deteccao", "lembrete", "confirmacao", "encerramento", "nps"];

describe("A sessão não cria automação de tipo de sistema", () => {
  for (const kind of SYSTEM_KINDS) {
    it(`Gerente não consegue inserir uma segunda automação '${kind}'`, async () => {
      let error = "";
      try {
        await db.as({ user: manager }, "insert into automations (client_id, kind, name) values ($1, $2, 'Duplicada') returning id", [A.id, kind]);
      } catch (e) { error = (e as Error).message; }
      expect(error).toMatch(/row-level security|violates/i);
    });
  }
  it("os tipos reservados sem tela continuam podendo ser criados pela sessão autorizada", async () => {
    const r = await db.as({ user: manager }, "insert into automations (client_id, kind, name) values ($1, 'reativacao', 'Minha reativação') returning id", [A.id]);
    expect(r.rows).toHaveLength(1);
  });
});

describe("Gatilhos só ligam tarefas à automação de sistema (managed)", () => {
  it("com uma linha duplicada não-managed já existindo, agendamento e conversa vão para as linhas managed", async () => {
    // Situação legada: duplicatas inseridas antes da correção (aqui via banco, sem passar pela RLS).
    for (const kind of ["lembrete", "confirmacao", "falta_deteccao", "encerramento", "nps"]) {
      await db.query("insert into automations (client_id, kind, name, active, managed) values ($1, $2, 'Duplicada legada', true, false)", [A.id, kind]);
    }
    // Um UPDATE move a linha de sistema para o fim do heap: sem o filtro "managed", o "limit 1" antigo escolheria a duplicada.
    await db.query("update automations set name = name where client_id = $1 and managed", [A.id]);
    const appt = String((await db.query(
      "insert into appointments (client_id, contact_id, starts_at, ends_at, status) values ($1, $2, '2030-01-10 10:00-03', '2030-01-10 11:00-03', 'marcado') returning id",
      [A.id, A.ids.contact],
    )).rows[0].id);
    const byAppt = (await db.query(
      `select au.kind, au.managed from automation_runs ar join automations au on au.id = ar.automation_id where ar.appointment_id = $1`, [appt],
    )).rows as { kind: string; managed: boolean }[];
    expect(byAppt.map((r) => r.kind).sort()).toEqual(["confirmacao", "falta_deteccao", "lembrete"]);
    expect(byAppt.every((r) => r.managed)).toBe(true);

    // Contato sem agendamento pendente: o NPS nasce no fechamento da conversa (com agendamento pendente, ele espera).
    const contact = String((await db.query("insert into contacts (client_id, name) values ($1, 'Sem agendamento') returning id", [A.id])).rows[0].id);
    const conv = String((await db.query("insert into conversations (client_id, contact_id, channel_id, status) values ($1, $2, $3, 'ia') returning id", [A.id, contact, A.ids.channel])).rows[0].id);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    const byConv = (await db.query(
      `select au.kind, au.managed from automation_runs ar join automations au on au.id = ar.automation_id where ar.conversation_id = $1`, [conv],
    )).rows as { kind: string; managed: boolean }[];
    expect(byConv.length).toBeGreaterThan(0);
    expect(byConv.every((r) => r.managed)).toBe(true);
  });
});

describe("Definição dos gatilhos", () => {
  const fns = ["appointments_falta_deteccao", "appointments_lembrete", "appointments_confirmacao", "messages_encerramento", "conversations_encerramento", "conversations_nps", "appointments_nps"];
  for (const fn of fns) {
    it(`${fn} procura a automação só entre as de sistema (managed) e com ordem definida`, async () => {
      const def = String((await db.query("select pg_get_functiondef(p.oid) as d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1", [fn])).rows[0].d);
      const selects = def.match(/from automations where client_id = new\.client_id and kind = '\w+'[^;]*;/g) ?? [];
      expect(selects.length).toBeGreaterThan(0);
      for (const s of selects) expect(s).toMatch(/and managed order by created_at limit 1/);
    });
  }
});
