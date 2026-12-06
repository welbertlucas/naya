// F60 (decisão do dono, 06/12/2026): limite por dia de envio em massa em cada número de WhatsApp por QR, contado no banco.
// reserve_bulk_send reserva uma vaga por tarefa no dia do fuso da empresa; sem vaga, devolve o início do dia seguinte.
// Só a equipe Naya muda o limite; a empresa vê o próprio, nunca o de outra. A fila agora conta as 24 h a partir de quando a tarefa ficou
// devida (send_after), para a campanha adiada pelo limite sair nos dias seguintes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, staffUser, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let staff: string;

const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0];
const newTask = async (c: Company, over: { created_at?: string; send_after?: string | null } = {}) => String((await one(
  "insert into crm_tasks (client_id, contact_id, kind, reason, message, created_at, send_after) values ($1, $2, 'mensagem_ia', 'Campanha: F60', 'Oi', coalesce($3::timestamptz, now()), $4) returning id",
  [c.id, c.ids.contact, over.created_at ?? null, over.send_after ?? null],
)).id);
const reserve = async (c: Company, task: string, channel = c.ids.channel) => (await one("select reserve_bulk_send($1, $2, $3) as r", [c.id, channel, task])).r as Date | null;
const used = async (c: Company) => Number((await one("select count(*)::int as n from bulk_send_slots where client_id = $1 and channel_id = $2", [c.id, c.ids.channel])).n);
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600000).toISOString();

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "QA");
  B = await company(db, "QB");
  staff = await staffUser(db);
  // As empresas de exemplo já nascem com um limite e uma vaga usada (fixtures); aqui cada teste parte do zero.
  for (const c of [A, B]) {
    await db.query("delete from bulk_send_slots where client_id = $1", [c.id]);
    await db.query("delete from channel_bulk_limits where client_id = $1", [c.id]);
  }
}, 90000);
afterAll(async () => db?.close());

describe("F60: reserve_bulk_send", () => {
  it("sem limite gravado vale 150; a mesma tarefa não conta duas vezes", async () => {
    const t = await newTask(A);
    expect(await reserve(A, t)).toBeNull();
    expect(await reserve(A, t)).toBeNull();
    expect(await used(A)).toBe(1);
  });

  it("acabou a vaga do dia: devolve o início do dia seguinte no fuso da empresa e não reserva", async () => {
    // A equipe Naya grava o limite (db.as desfaz no fim; a gravação que fica vem do servidor, como a do painel da equipe).
    expect((await db.as({ user: staff }, "insert into channel_bulk_limits (channel_id, client_id, daily_limit) values ($1, $2, 2) returning 1", [A.ids.channel, A.id])).rowCount).toBe(1);
    await db.query("insert into channel_bulk_limits (channel_id, client_id, daily_limit, updated_by_name) values ($1, $2, 2, 'Equipe Naya')", [A.ids.channel, A.id]);
    const second = await newTask(A);
    expect(await reserve(A, second)).toBeNull(); // 2ª vaga do dia
    const third = await newTask(A);
    const r = await reserve(A, third);
    const expected = (await one("select ((((now() at time zone coalesce(timezone, 'America/Sao_Paulo'))::date) + 1)::timestamp at time zone coalesce(timezone, 'America/Sao_Paulo')) as t from clients where id = $1", [A.id])).t as Date;
    expect(r && new Date(r).toISOString()).toBe(new Date(expected).toISOString());
    expect(await used(A)).toBe(2);
  });

  it("vaga devolvida (envio que não saiu) libera o dia", async () => {
    const slot = (await one("select crm_task_id from bulk_send_slots where client_id = $1 order by created_at desc limit 1", [A.id])).crm_task_id;
    await db.query("delete from bulk_send_slots where crm_task_id = $1", [slot]);
    expect(await reserve(A, await newTask(A))).toBeNull();
  });

  it("número de outra empresa: recusa", async () => {
    expect(await rejects(db.query("select reserve_bulk_send($1, $2, $3)", [A.id, B.ids.channel, await newTask(A)]))).toMatch(/não encontrado/);
  });

  it("limite zero pausa o envio em massa do número", async () => {
    await db.query("insert into channel_bulk_limits (channel_id, client_id, daily_limit) values ($1, $2, 0)", [B.ids.channel, B.id]);
    expect(await reserve(B, await newTask(B))).not.toBeNull();
  });
});

describe("F60: quem vê e quem muda o limite", () => {
  it("o dono da empresa vê o limite, mas não aumenta nem cria", async () => {
    expect((await db.as({ user: A.owner }, "select daily_limit from channel_bulk_limits where channel_id = $1", [A.ids.channel])).rows).toEqual([{ daily_limit: 2 }]);
    expect((await db.as({ user: A.owner }, "update channel_bulk_limits set daily_limit = 1000 where channel_id = $1 returning 1", [A.ids.channel])).rowCount).toBe(0);
    expect(await rejects(db.as({ user: B.owner }, "insert into channel_bulk_limits (channel_id, client_id, daily_limit) values ($1, $2, 1000)", [B.ids.channel, B.id]))).toBeTruthy();
    expect((await one("select daily_limit from channel_bulk_limits where channel_id = $1", [A.ids.channel])).daily_limit).toBe(2);
  });

  it("a equipe Naya muda; o limite tem de ser de um número da própria empresa", async () => {
    expect((await db.as({ user: staff }, "update channel_bulk_limits set daily_limit = 3 where channel_id = $1 returning 1", [A.ids.channel])).rowCount).toBe(1);
    expect(await rejects(db.query("insert into channel_bulk_limits (channel_id, client_id) values ($1, $2)", [B.ids.channel, A.id]))).toMatch(/não é desta empresa/);
    expect(await rejects(db.query("update channel_bulk_limits set daily_limit = 2000 where channel_id = $1", [A.ids.channel]))).toBeTruthy();
  });

  it("isolamento: uma empresa não lê o limite nem as vagas de outra", async () => {
    expect((await db.as({ user: B.owner }, "select 1 from channel_bulk_limits where client_id = $1", [A.id])).rows.length).toBe(0);
    expect((await db.as({ user: B.owner }, "select 1 from bulk_send_slots where client_id = $1", [A.id])).rows.length).toBe(0);
    expect((await db.as({ user: A.owner }, "select 1 from bulk_send_slots where client_id = $1", [A.id])).rows.length).toBeGreaterThan(0); // o dono tem Radar
  });

  it("ninguém da empresa grava vaga direto nem chama a reserva", async () => {
    expect(await rejects(db.as({ user: A.owner }, "insert into bulk_send_slots (client_id, channel_id, crm_task_id, local_day) values ($1, $2, $3, current_date)", [A.id, A.ids.channel, await newTask(A)]))).toBeTruthy();
    expect(await rejects(db.as({ user: A.owner }, "select reserve_bulk_send($1, $2, $3)", [A.id, A.ids.channel, await newTask(A)]))).toBeTruthy();
  });
});

describe("F60: a fila pega a tarefa adiada para outro dia", () => {
  const claimIds = async () => (await db.query("select id from claim_crm_tasks(1000)")).rows.map((r) => String(r.id));
  it("criada há 30 h e devida há 1 minuto: sai (antes ficava parada para sempre)", async () => {
    const t = await newTask(A, { created_at: hoursAgo(30), send_after: hoursAgo(1 / 60) });
    expect(await claimIds()).toContain(t);
  });
  it("criada há 30 h sem send_after, ou devida há mais de 24 h: continua de fora", async () => {
    const old = await newTask(A, { created_at: hoursAgo(30) });
    const stale = await newTask(A, { created_at: hoursAgo(60), send_after: hoursAgo(25) });
    const ids = await claimIds();
    expect(ids).not.toContain(old);
    expect(ids).not.toContain(stale);
  });
});
