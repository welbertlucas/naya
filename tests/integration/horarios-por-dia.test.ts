// Migration 20261214000001: horários por dia, janela de agendamento e datas especiais. Restrições do banco, permissões e isolamento.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const insHours = "insert into business_hours (client_id, weekday, open_time, close_time, book_from, book_until) values ($1, $2, $3, $4, $5, $6)";
const insEx = "insert into business_exceptions (client_id, day, kind, open_time, close_time, book_from, book_until) values ($1, $2, $3, $4, $5, $6, $7)";

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "A");
  B = await company(db, "B");
}, 60000);
afterAll(async () => db?.close());

describe("business_hours: restrições", () => {
  it("funcionamento 05:00-23:00 com janela de agendamento 08:00-20:00 é aceito (a fixture já grava um assim na segunda)", async () => {
    expect((await db.query("select weekday from business_hours where client_id = $1 and book_from = '08:00'", [A.id])).rows).toHaveLength(1);
    expect((await db.as({ user: A.owner }, insHours, [A.id, 3, "05:00", "23:00", "08:00", "20:00"])).rowCount).toBe(1);
  });
  it("dia da semana de 0 a 6, um por empresa", async () => {
    await rejects(db.query(insHours, [A.id, 7, "09:00", "18:00", null, null]));
    await rejects(db.query(insHours, [A.id, -1, "09:00", "18:00", null, null]));
    await rejects(db.query(insHours, [A.id, 1, "09:00", "18:00", null, null])); // segunda já existe na fixture
  });
  it("fechamento depois da abertura", async () => {
    await rejects(db.query(insHours, [A.id, 2, "18:00", "09:00", null, null]));
    await rejects(db.query(insHours, [A.id, 2, "09:00", "09:00", null, null]));
  });
  it("janela inteira (as duas ou nenhuma), dentro do funcionamento e com fim depois do início", async () => {
    await rejects(db.query(insHours, [A.id, 2, "09:00", "18:00", "10:00", null]));
    await rejects(db.query(insHours, [A.id, 2, "09:00", "18:00", "08:00", "17:00"])); // começa antes de abrir
    await rejects(db.query(insHours, [A.id, 2, "09:00", "18:00", "10:00", "19:00"])); // termina depois de fechar
    await rejects(db.query(insHours, [A.id, 2, "09:00", "18:00", "15:00", "14:00"]));
    expect((await db.query(insHours, [A.id, 2, "09:00", "18:00", "10:00", "17:00"])).rowCount).toBe(1);
  });
});

describe("business_exceptions: restrições", () => {
  it("fechado dispensa horário; horário especial exige abertura e fechamento", async () => {
    expect((await db.query(insEx, [A.id, "2027-12-26", "fechado", null, null, null, null])).rowCount).toBe(1);
    await rejects(db.query(insEx, [A.id, "2027-12-27", "horario_especial", null, null, null, null]));
    await rejects(db.query(insEx, [A.id, "2027-12-27", "horario_especial", "13:00", "09:00", null, null]));
    expect((await db.query(insEx, [A.id, "2027-12-27", "horario_especial", "09:00", "13:00", "10:00", "12:00"])).rowCount).toBe(1);
  });
  it("tipo desconhecido, janela fora do horário e duas datas iguais são recusados", async () => {
    await rejects(db.query(insEx, [A.id, "2027-12-28", "folga", null, null, null, null]));
    await rejects(db.query(insEx, [A.id, "2027-12-28", "horario_especial", "09:00", "13:00", "08:00", "12:00"]));
    await rejects(db.query(insEx, [A.id, "2027-12-25", "fechado", null, null, null, null])); // a fixture já fechou o Natal
  });
  it("nome de até 80 caracteres", async () => {
    await rejects(db.query("insert into business_exceptions (client_id, day, kind, label) values ($1, '2027-12-29', 'fechado', $2)", [A.id, "x".repeat(81)]));
  });
});

describe("permissões e isolamento entre empresas", () => {
  it("quem tem a permissão de configurações grava na própria empresa", async () => {
    expect((await db.as({ user: A.owner }, insEx, [A.id, "2027-11-02", "fechado", null, null, null, null])).rowCount).toBe(1);
  });
  it("a recepção (sem configurações) lê, mas não grava nem altera nem apaga", async () => {
    expect((await db.as({ user: A.reception }, "select weekday from business_hours where client_id = $1", [A.id])).rows.length).toBeGreaterThan(0);
    await rejects(db.as({ user: A.reception }, insHours, [A.id, 4, "09:00", "18:00", null, null]));
    await rejects(db.as({ user: A.reception }, insEx, [A.id, "2027-11-03", "fechado", null, null, null, null]));
    expect((await db.as({ user: A.reception }, "update business_hours set open_time = '06:00' where client_id = $1", [A.id])).rowCount).toBe(0);
    expect((await db.as({ user: A.reception }, "delete from business_exceptions where client_id = $1", [A.id])).rowCount).toBe(0);
  });
  it("o dono da empresa A não lê, grava, altera nem apaga nada da empresa B", async () => {
    expect((await db.as({ user: A.owner }, "select * from business_hours where client_id = $1", [B.id])).rows).toEqual([]);
    expect((await db.as({ user: A.owner }, "select * from business_exceptions where client_id = $1", [B.id])).rows).toEqual([]);
    await rejects(db.as({ user: A.owner }, insHours, [B.id, 5, "09:00", "18:00", null, null]));
    await rejects(db.as({ user: A.owner }, insEx, [B.id, "2027-11-04", "fechado", null, null, null, null]));
    expect((await db.as({ user: A.owner }, "update business_hours set open_time = '06:00' where client_id = $1", [B.id])).rowCount).toBe(0);
    expect((await db.as({ user: A.owner }, "delete from business_exceptions where client_id = $1", [B.id])).rowCount).toBe(0);
  });
  it("visitante não lê nada", async () => {
    await rejects(db.as("anon", "select * from business_hours"));
  });
  it("apagar a empresa leva os horários e as datas junto", async () => {
    const C = await company(db, "C");
    expect(Number((await db.query("select count(*)::int as n from business_hours where client_id = $1", [C.id])).rows[0].n)).toBe(1);
    await db.query("delete from clients where id = $1", [C.id]);
    expect(Number((await db.query("select count(*)::int as n from business_hours where client_id = $1", [C.id])).rows[0].n)).toBe(0);
    expect(Number((await db.query("select count(*)::int as n from business_exceptions where client_id = $1", [C.id])).rows[0].n)).toBe(0);
  });
});
