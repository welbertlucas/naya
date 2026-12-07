// F67: as actions de Conversas, do chat da equipe, das atas e dos relatórios dependem das regras de acesso do banco (usam a sessão de quem está
// logado). Aqui, no banco de verdade: um perfil SEM a permissão da área não altera nada, e ninguém de outra empresa alcança nada.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let soClientes: string; // perfil só com "clientes": sem conversas, sem relatórios, sem equipe
const DENY = /row-level security|permission denied/;
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0];

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "PA");
  B = await company(db, "PB");
  soClientes = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [soClientes, `so-clientes-${soClientes.slice(0, 6)}@teste.naya`]);
  const role = (await one("insert into roles (client_id, name, perms, is_owner) values ($1, 'Só clientes F67', '{clientes}', false) returning id", [A.id])).id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Só clientes')", [A.id, soClientes, role]);
}, 90000);
afterAll(async () => db?.close());

describe("F67: Conversas sem a permissão 'conversas'", () => {
  it("não assume, não devolve para a IA, não encerra nem marca como não lida", async () => {
    for (const sql of [
      "update conversations set status = 'humano', assignee = auth.uid() where id = $1",
      "update conversations set status = 'ia', assignee = null where id = $1",
      "update conversations set status = 'encerrada' where id = $1",
    ]) expect((await db.as({ user: soClientes }, sql, [A.ids.conversation])).rowCount, sql).toBe(0);
    expect(String((await one("select status from conversations where id = $1", [A.ids.conversation])).status)).not.toBe("encerrada");
  });
  it("não grava resposta nem nota e não apaga nota", async () => {
    expect(await rejects(db.as({ user: soClientes }, "insert into messages (client_id, conversation_id, channel_id, direction, author, body) values ($1, $2, $3, 'out', 'equipe', 'oi')", [A.id, A.ids.conversation, A.ids.channel]))).toMatch(DENY);
    expect(await rejects(db.as({ user: soClientes }, "insert into conversation_notes (client_id, conversation_id, body) values ($1, $2, 'nota')", [A.id, A.ids.conversation]))).toMatch(DENY);
    expect((await db.as({ user: soClientes }, "delete from conversation_notes where client_id = $1", [A.id])).rowCount).toBe(0);
  });
  it("dono de outra empresa também não", async () => {
    expect((await db.as({ user: B.owner }, "update conversations set status = 'encerrada' where id = $1", [A.ids.conversation])).rowCount).toBe(0);
    expect(await rejects(db.as({ user: B.owner }, "insert into conversation_notes (client_id, conversation_id, body) values ($1, $2, 'nota')", [A.id, A.ids.conversation]))).toMatch(DENY);
  });
});

describe("F67: chat da equipe", () => {
  it("quem é de outra empresa não lê nem escreve no grupo geral", async () => {
    const general = (await one("select id from team_rooms where client_id = $1 and is_general", [A.id])).id;
    expect((await db.as({ user: B.owner }, "select id from team_messages where room_id = $1", [general])).rows).toHaveLength(0);
    expect(await rejects(db.as({ user: B.owner }, "insert into team_messages (client_id, room_id, body) values ($1, $2, 'oi')", [A.id, general]))).toMatch(DENY);
  });
  it("sem a permissão 'equipe' não cria nem apaga grupo, e não apaga mensagem dos outros", async () => {
    expect(await rejects(db.as({ user: soClientes }, "insert into team_rooms (client_id, name) values ($1, 'Grupo novo')", [A.id]))).toMatch(DENY);
    expect((await db.as({ user: soClientes }, "delete from team_rooms where client_id = $1 and not is_general", [A.id])).rowCount).toBe(0);
    expect((await db.as({ user: soClientes }, "delete from team_messages where client_id = $1 and user_id <> auth.uid()", [A.id])).rowCount).toBe(0);
  });
});

describe("F67: atas e relatórios sem a permissão 'relatorios'", () => {
  it("não lê, não cria, não edita e não apaga", async () => {
    for (const t of ["meeting_minutes", "reports"]) {
      expect((await db.as({ user: soClientes }, `select id from ${t} where client_id = $1`, [A.id])).rows, t).toHaveLength(0);
      expect((await db.as({ user: soClientes }, `update ${t} set title = 'x' where client_id = $1`, [A.id])).rowCount, t).toBe(0);
      expect((await db.as({ user: soClientes }, `delete from ${t} where client_id = $1`, [A.id])).rowCount, t).toBe(0);
    }
    expect(await rejects(db.as({ user: soClientes }, "insert into meeting_minutes (client_id, title, content) values ($1, 'x', 'y')", [A.id]))).toMatch(DENY);
    expect(await rejects(db.as({ user: soClientes }, "insert into reports (client_id, title, period_label, date_from, date_to, doc, slides) values ($1, 'x', 'y', '2026-01-01', '2026-01-31', '{}', '[]')", [A.id]))).toMatch(DENY);
  });
});
