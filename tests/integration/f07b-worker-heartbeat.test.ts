// F07-B: tabela worker_heartbeats (batimento do automations-worker). Só o servidor (service_role) lê e escreve; ninguém logado nem visitante.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "HB");
}, 60000);
afterAll(async () => db?.close());

// Executa como service_role e desfaz.
async function asService<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try {
    await db.query("set local role service_role");
    return await fn();
  } finally {
    await db.query("rollback");
  }
}

describe("F07-B: tabela worker_heartbeats", () => {
  it("existe com as colunas combinadas, uma linha por worker, sem client_id (global, sem dado de empresa)", async () => {
    const cols = (await db.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'worker_heartbeats' order by ordinal_position")).rows.map((r) => r.column_name);
    expect(cols).toEqual(["worker", "last_started_at", "last_finished_at", "last_ok_at", "last_error", "last_result"]);
    const pk = (await db.query("select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey) where i.indrelid = 'public.worker_heartbeats'::regclass and i.indisprimary")).rows;
    expect(pk).toEqual([{ attname: "worker" }]);
  });

  it("a migration já deixa a linha 'automations' em dia (sem alarme falso logo depois de aplicar) e repetir a inserção não muda nada", async () => {
    const r = (await db.query("select worker, last_started_at, last_ok_at, last_finished_at, last_error from worker_heartbeats")).rows;
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ worker: "automations", last_finished_at: null, last_error: null });
    expect(r[0].last_started_at).not.toBeNull();
    expect(r[0].last_ok_at).not.toBeNull();
    const before = JSON.stringify(r);
    await db.query("insert into worker_heartbeats (worker, last_started_at, last_ok_at) values ('automations', now() + interval '1 day', now() + interval '1 day') on conflict (worker) do nothing");
    expect(JSON.stringify((await db.query("select worker, last_started_at, last_ok_at, last_finished_at, last_error from worker_heartbeats")).rows)).toBe(before);
  });

  it("RLS ligado e nenhuma política: nem o dono da empresa, nem a recepção, nem visitante leem ou escrevem", async () => {
    const rls = (await db.query("select relrowsecurity as on from pg_class where oid = 'public.worker_heartbeats'::regclass")).rows[0].on;
    expect(rls).toBe(true);
    expect((await db.query("select count(*)::int as n from pg_policies where tablename = 'worker_heartbeats'")).rows[0].n).toBe(0);
    for (const who of [{ user: A.owner }, { user: A.reception }, "anon" as const]) {
      expect(await rejects(db.as(who, "select * from worker_heartbeats")), JSON.stringify(who)).toMatch(/permission denied for table worker_heartbeats/);
      expect(await rejects(db.as(who, "insert into worker_heartbeats (worker, last_started_at) values ('falso', now())"))).toMatch(/permission denied/);
      expect(await rejects(db.as(who, "update worker_heartbeats set last_ok_at = now()"))).toMatch(/permission denied/);
      expect(await rejects(db.as(who, "delete from worker_heartbeats"))).toMatch(/permission denied/);
    }
    const priv = (await db.query(
      `select has_table_privilege('anon', 'public.worker_heartbeats', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as anon,
              has_table_privilege('authenticated', 'public.worker_heartbeats', 'SELECT') as auth_sel,
              has_table_privilege('authenticated', 'public.worker_heartbeats', 'INSERT') as auth_ins,
              has_table_privilege('authenticated', 'public.worker_heartbeats', 'TRUNCATE') as auth_trunc`,
    )).rows[0];
    expect(priv).toEqual({ anon: false, auth_sel: false, auth_ins: false, auth_trunc: false });
  });

  it("service_role lê, grava início, atualiza o fim e vê o resultado (o que a rota do worker faz)", async () => {
    await asService(async () => {
      await db.query("insert into worker_heartbeats (worker, last_started_at) values ('automations', now()) on conflict (worker) do update set last_started_at = excluded.last_started_at");
      await db.query("update worker_heartbeats set last_finished_at = now(), last_ok_at = now(), last_error = null, last_result = $1 where worker = 'automations'", [JSON.stringify({ processed: 2 })]);
      const row = (await db.query("select last_error, last_result from worker_heartbeats where worker = 'automations'")).rows[0];
      expect(row).toEqual({ last_error: null, last_result: { processed: 2 } });
      expect((await db.query("select count(*)::int as n from worker_heartbeats")).rows[0].n).toBe(1);
    });
  });

  it("o filtro de 'fila vencida' do endpoint é o mesmo da fila que o worker principal reivindica (e-mail marketing tem fila própria)", async () => {
    const def = String((await db.query("select pg_get_functiondef('public.claim_automation_runs(integer)'::regprocedure) as d")).rows[0].d);
    expect(def).toContain("channel is distinct from 'email'");
    const auto = A.ids.automation;
    const mk = (channel: string | null) =>
      db.query(
        "insert into automation_runs (client_id, automation_id, contact_id, step, due_at, status, channel, event_key) values ($1, $2, $3, $4, now() - interval '30 minutes', 'agendado', $5, $6)",
        [A.id, auto, A.ids.contact, 777 + Math.floor(Math.random() * 100000), channel, channel ? `evt-${Math.random()}` : null],
      );
    await db.query("begin");
    try {
      await mk("email");
      // o filtro do endpoint, em SQL: status = 'agendado' and due_at < corte and (channel is null or channel <> 'email')
      const sql = "select count(*)::int as n from automation_runs where client_id = $1 and status = 'agendado' and due_at < now() - interval '15 minutes' and (channel is null or channel <> 'email')";
      const antes = Number((await db.query(sql, [A.id])).rows[0].n);
      await mk(null);
      expect(Number((await db.query(sql, [A.id])).rows[0].n)).toBe(antes + 1); // a da fila principal conta; a de e-mail não conta
    } finally {
      await db.query("rollback");
    }
  });
});
