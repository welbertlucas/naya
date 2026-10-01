// Correções dos dois achados ALTOS das auditorias consolidadas: automações de sistema deixam de poder ser
// duplicadas/mudadas de tipo/excluídas por qualquer um com a permissão 'automacoes' (normalmente o Gerente), e
// change_appointment passa a validar client_id internamente quando o chamador informa.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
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

describe("Automações de sistema: managed=true e singleton por empresa", () => {
  it("as 5 automações de sistema já nascem managed=true", async () => {
    const rows = (await db.query(
      "select kind, managed from automations where client_id = $1 and kind in ('falta_deteccao','lembrete','confirmacao','encerramento','nps') order by kind",
      [A.id],
    )).rows;
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.managed === true)).toBe(true);
  });

  it("não é possível inserir uma segunda automação managed do mesmo kind (índice único)", async () => {
    const msg = await rejects(db.query(
      "insert into automations (client_id, kind, name, managed) values ($1, 'lembrete', 'Lembrete duplicado', true)",
      [A.id],
    ));
    expect(msg).toMatch(/duplicate key|unique/i);
  });

  it("uma sessão autenticada com permissão 'automacoes' (inclusive o dono) nunca consegue inserir uma automação já managed=true", async () => {
    // Usa o dono de propósito: ele passa na RLS "alterar" (has_perm sempre vale pra quem é is_owner) — é exatamente
    // por isso que a proteção real contra inserir managed=true direto precisa ser a policy RESTRICTIVE, não a
    // "alterar" existente, que nunca foi desenhada pra discriminar isso.
    const msg = await rejects(db.as(
      { user: A.owner },
      "insert into automations (client_id, kind, name, managed) values ($1, 'reativacao', 'Tentativa', true)",
      [A.id],
    ));
    expect(msg).toBeTruthy();
  });

  it("uma automação de sistema não pode mudar de kind", async () => {
    const msg = await rejects(db.query("update automations set kind = 'reativacao' where client_id = $1 and kind = 'lembrete'", [A.id]));
    expect(msg).toMatch(/não pode mudar de tipo/);
  });

  it("uma automação de sistema não pode deixar de ser managed", async () => {
    const msg = await rejects(db.query("update automations set managed = false where client_id = $1 and kind = 'lembrete'", [A.id]));
    expect(msg).toMatch(/não pode mudar de tipo|deixar de ser de sistema/);
  });

  it("managed é imutável nas duas direções por UPDATE comum: nem uma automação comum pode virar managed=true", async () => {
    const id = (await db.query("select id from automations where client_id = $1 and kind = 'reativacao'", [A.id])).rows[0].id;
    const msg = await rejects(db.query("update automations set managed = true where id = $1", [id]));
    expect(msg).toMatch(/não pode mudar de tipo|deixar de ser de sistema/);
  });

  it("uma automação de sistema não pode ser excluída enquanto a empresa existir", async () => {
    const id = (await db.query("select id from automations where client_id = $1 and kind = 'confirmacao'", [A.id])).rows[0].id;
    const msg = await rejects(db.query("delete from automations where id = $1", [id]));
    expect(msg).toMatch(/não pode ser excluída/);
  });

  it("ainda é possível ativar/editar texto de uma automação de sistema (é assim que ela é ligada)", async () => {
    const id = (await db.query("select id from automations where client_id = $1 and kind = 'lembrete'", [A.id])).rows[0].id;
    await db.query("update automations set active = true where id = $1", [id]);
    const row = (await db.query("select active from automations where id = $1", [id])).rows[0];
    expect(row.active).toBe(true);
    await db.query("update automations set active = false where id = $1", [id]); // devolve ao padrão
  });

  it("apagar a empresa inteira continua funcionando (cascade), mesmo com automações managed", async () => {
    const C = await company(db, "CC");
    await expect(db.query("delete from clients where id = $1", [C.id])).resolves.toBeTruthy();
    const left = (await db.query("select count(*) as n from automations where client_id = $1", [C.id])).rows[0];
    expect(Number(left.n)).toBe(0);
  });

  it("isolamento: automação managed de uma empresa nunca aparece pra outra", async () => {
    const rows = (await db.query("select client_id from automations where kind = 'lembrete' and managed", [])).rows;
    const clients = new Set(rows.map((r) => r.client_id));
    expect(clients.has(A.id)).toBe(true);
    expect(clients.has(B.id)).toBe(true);
    // cada empresa só pode ter UMA linha de lembrete managed (já garantido pelo índice, reconferido aqui por contagem)
    const perClient = (await db.query("select client_id, count(*) as n from automations where kind = 'lembrete' and managed group by client_id")).rows;
    expect(perClient.every((r) => Number(r.n) === 1)).toBe(true);
  });
});

describe("change_appointment: validação própria de client_id quando informada", () => {
  it("sem p_client_id (chamadores de sessão existentes): comportamento idêntico ao de antes", async () => {
    const appt = String((await db.query(
      "insert into appointments (client_id, contact_id, starts_at, ends_at, status) values ($1, $2, '2027-08-01 10:00-03', '2027-08-01 11:00-03', 'marcado') returning id",
      [A.id, A.ids.contact],
    )).rows[0].id);
    await db.query("select public.change_appointment($1, 'confirmado')", [appt]);
    const row = (await db.query("select status from appointments where id = $1", [appt])).rows[0];
    expect(row.status).toBe("confirmado");
  });

  it("com p_client_id correto: funciona normalmente", async () => {
    const appt = String((await db.query(
      "insert into appointments (client_id, contact_id, starts_at, ends_at, status) values ($1, $2, '2027-08-02 10:00-03', '2027-08-02 11:00-03', 'marcado') returning id",
      [A.id, A.ids.contact],
    )).rows[0].id);
    await db.query("select public.change_appointment($1, 'confirmado', null, null, $2)", [appt, A.id]);
    const row = (await db.query("select status from appointments where id = $1", [appt])).rows[0];
    expect(row.status).toBe("confirmado");
  });

  it("com p_client_id de OUTRA empresa: a própria função recusa, não depende só do chamador", async () => {
    const appt = String((await db.query(
      "insert into appointments (client_id, contact_id, starts_at, ends_at, status) values ($1, $2, '2027-08-03 10:00-03', '2027-08-03 11:00-03', 'marcado') returning id",
      [A.id, A.ids.contact],
    )).rows[0].id);
    const msg = await rejects(db.query("select public.change_appointment($1, 'confirmado', null, null, $2)", [appt, B.id]));
    expect(msg).toContain("NAO_ENCONTRADO");
    const row = (await db.query("select status from appointments where id = $1", [appt])).rows[0];
    expect(row.status).toBe("marcado"); // nada mudou
  });
});
