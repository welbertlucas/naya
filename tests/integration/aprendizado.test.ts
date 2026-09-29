// Aprendizado do Cérebro (Etapa 5D): histórico para desfazer e sugestões da equipe, sempre dentro da empresa.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "LA");
  B = await company(db, "LB");
}, 60000);
afterAll(async () => db?.close());

describe("Desfazer no Cérebro", () => {
  it("apagar guarda a versão inteira; o dono consegue recriar o item com o mesmo id", async () => {
    await db.query("delete from brain_items where id = $1", [A.ids.item]);
    const h = (await db.query("select before from brain_history where client_id = $1 and action = 'apagou' order by id desc limit 1", [A.id])).rows[0];
    const old = h.before as { id: string; answer: string; key: string };
    expect(old).toMatchObject({ id: A.ids.item, answer: "Seg a sáb, 9h às 18h", key: "horarios" });
    const sql = "insert into brain_items (id, client_id, layer, key, question, answer) values ($1, $2, 'operations', 'horarios', 'Horário', $3)";
    expect((await db.as({ user: A.owner }, sql, [old.id, A.id, old.answer])).rowCount).toBe(1); // o dono pode (teste desfeito no fim)
    await rejects(db.as({ user: B.owner }, sql, [old.id, A.id, old.answer])); // outra empresa não
    await db.query(sql, [old.id, A.id, old.answer]);
    expect((await db.query("select count(*)::int n from brain_chunks where item_id = $1", [old.id])).rows[0].n).toBe(1); // o trecho volta
  });
  it("alterar guarda o antes e o depois; a recepção não desfaz nada (sem permissão do Cérebro)", async () => {
    await db.query("update brain_items set answer = 'Seg a sex, 8h às 20h' where id = $1", [A.ids.item]);
    const h = (await db.query("select before->>'answer' b, after->>'answer' a from brain_history where client_id = $1 and action = 'alterou' order by id desc limit 1", [A.id])).rows[0];
    expect(h).toEqual({ b: "Seg a sáb, 9h às 18h", a: "Seg a sex, 8h às 20h" });
    const r = await db.as({ user: A.reception }, "update brain_items set answer = 'x' where id = $1", [A.ids.item]);
    expect(r.rowCount).toBe(0);
  });
  it("o histórico de uma empresa não aparece para a outra", async () => {
    expect((await db.as({ user: B.owner }, "select count(*)::int n from brain_history where client_id = $1", [A.id])).rows[0].n).toBe(0);
    expect((await db.as({ user: A.owner }, "select count(*)::int n from brain_history where client_id = $1", [A.id])).rows[0].n).toBeGreaterThan(0);
  });
});

describe("Sugestões de onde vieram", () => {
  it("sugestão da equipe ou da IA; outro valor é recusado", async () => {
    await db.query("insert into brain_pending (client_id, kind, question, suggested_answer, origin) values ($1, 'sugestao_faq', 'Atendem domingo?', 'Não, só de segunda a sábado.', 'equipe')", [A.id]);
    expect((await db.query("select origin from brain_pending where client_id = $1 and kind = 'sem_resposta'", [A.id])).rows[0].origin).toBe("ia");
    await rejects(db.query("insert into brain_pending (client_id, kind, question, origin) values ($1, 'sugestao_faq', 'x', 'outro')", [A.id]));
  });
});
