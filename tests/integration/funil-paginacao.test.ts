// Funil: a paginação por posição (offset) com desempate por id não repete nem pula contatos, e respeita o isolamento entre empresas.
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
  // 25 contatos na etapa "cliente" da empresa A (todos com a mesma última atividade, para exigir o desempate por id) e 3 na B.
  for (let i = 0; i < 25; i++) await db.query("insert into contacts (client_id, name, pipeline_stage) values ($1, $2, 'cliente')", [A.id, `Cliente A ${i}`]);
  for (let i = 0; i < 3; i++) await db.query("insert into contacts (client_id, name, pipeline_stage) values ($1, $2, 'cliente')", [B.id, `Cliente B ${i}`]);
}, 60000);
afterAll(async () => db?.close());

const page = async (user: string, client: string, offset: number, size: number) =>
  (await db.as({ user }, "select id from contact_crm where client_id = $1 and pipeline_stage = 'cliente' order by last_activity desc nulls last, id limit $2 offset $3", [client, size, offset])).rows.map((r) => String(r.id));

describe("paginação do Funil", () => {
  it("as páginas somam todos os contatos da etapa, sem repetir nem pular", async () => {
    const total = Number((await db.as({ user: A.owner }, "select count(*)::int as n from contact_crm where client_id = $1 and pipeline_stage = 'cliente'", [A.id])).rows[0].n);
    expect(total).toBeGreaterThanOrEqual(25);
    const first = await page(A.owner, A.id, 0, 10);
    const second = await page(A.owner, A.id, 10, 20);
    const rest = await page(A.owner, A.id, 30, 20);
    const all = [...first, ...second, ...rest];
    expect(first).toHaveLength(10);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(total);
  });
  it("outra empresa não aparece na página (nem pedindo o id dela)", async () => {
    expect(await page(A.owner, B.id, 0, 20)).toEqual([]);
    expect((await page(B.owner, B.id, 0, 20)).length).toBe(3);
  });
});
