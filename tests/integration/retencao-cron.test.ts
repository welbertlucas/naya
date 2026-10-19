// F31: retenção de 7 dias do histórico do pg_cron (supabase/migrations/20261213000004_limpeza_historico_cron.sql).
// A LÓGICA do delete roda contra uma tabela de teste com o formato de cron.job_run_details (PGlite e Supabase). O job real e o efeito sobre
// cron.job_run_details só rodam no Supabase completo (TEST_DATABASE_URL), onde o pg_cron existe.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";

const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/20261213000004_limpeza_historico_cron.sql"), "utf8");
const COMMAND = (MIGRATION.match(/\$job\$([\s\S]*?)\$job\$/)?.[1] ?? "").trim();
const JOB = "limpeza-historico-cron";
const norm = (s: string) => s.replace(/\s+/g, " ").trim();

let db: TestDb;
beforeAll(async () => {
  db = await openDb();
}, 60000);
afterAll(async () => db?.close());

describe("F31: lógica da retenção de 7 dias (tabela de teste com o formato de cron.job_run_details)", () => {
  const S = "retencao_cron_teste";
  const sql = () => COMMAND.replace("cron.job_run_details", `${S}.job_run_details`);
  beforeAll(async () => {
    await db.query(`drop schema if exists ${S} cascade`);
    await db.query(`create schema ${S}`);
    await db.query(`create table ${S}.job_run_details (jobid bigint, runid bigint primary key, status text, start_time timestamptz, end_time timestamptz)`);
  });
  afterAll(async () => {
    await db?.query(`drop schema if exists ${S} cascade`);
  });

  it("extrai da migration o comando do job", () => {
    expect(COMMAND).toMatch(/^delete from cron\.job_run_details where /);
  });

  it("apaga só o que tem mais de 7 dias (por end_time ou, sem ele, por start_time) e mantém o resto", async () => {
    await db.query(`insert into ${S}.job_run_details (runid, jobid, status, start_time, end_time) values
      (1, 1, 'succeeded', now() - interval '8 days', now() - interval '8 days'),
      (2, 1, 'succeeded', now() - interval '6 days 23 hours', now() - interval '6 days 23 hours'),
      (3, 1, 'running', now() - interval '9 days', null),
      (4, 1, 'running', now() - interval '1 day', null),
      (5, 1, 'failed', now() - interval '7 days 1 minute', now() - interval '7 days 1 minute'),
      (6, 1, 'succeeded', now() - interval '6 days 23 hours 59 minutes', now() - interval '6 days 23 hours 59 minutes')`);
    const r = await db.query(sql());
    expect(r.rowCount).toBe(3);
    const left = await db.query(`select runid from ${S}.job_run_details order by runid`);
    expect(left.rows.map((x) => Number(x.runid))).toEqual([2, 4, 6]);
  });

  it("rodar de novo no mesmo dia não apaga mais nada (idempotente)", async () => {
    expect((await db.query(sql())).rowCount).toBe(0);
  });
});

describe("F31: aplicar a migration", () => {
  it("reaplicar a migration não falha onde o pg_cron não existe (PGlite): vira aviso", async () => {
    if (db.kind !== "pglite" || !db.exec) return;
    await expect(db.exec(MIGRATION)).resolves.toBeDefined();
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("Supabase completo: o job real no pg_cron", () => {
  it("o job está agendado, ativo, às 07:15 UTC, com o comando da migration (SQL puro)", async () => {
    const r = await db.query("select schedule, command, active from cron.job where jobname = $1", [JOB]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ schedule: "15 7 * * *", active: true });
    expect(norm(String(r.rows[0].command))).toBe(norm(COMMAND));
  });

  it("o comando do job apaga de cron.job_run_details o que tem mais de 7 dias e mantém o recente", async () => {
    const tag = `teste-retencao-${Date.now()}`;
    // runid explícito: o papel do CI não tem permissão na sequência runid_seq
    const runid = 9_000_000_000_000 + (Date.now() % 1_000_000_000) * 2;
    await db.query(
      `insert into cron.job_run_details (runid, jobid, database, username, command, status, start_time, end_time) values
        ($2, null, current_database(), current_user, $1, 'succeeded', now() - interval '8 days', now() - interval '8 days'),
        ($2 + 1, null, current_database(), current_user, $1, 'succeeded', now() - interval '1 day', now() - interval '1 day')`,
      [tag, runid],
    );
    try {
      const job = await db.query("select command from cron.job where jobname = $1", [JOB]);
      await db.query(String(job.rows[0].command));
      const r = await db.query("select count(*) as n, count(*) filter (where end_time > now() - interval '2 days') as recentes from cron.job_run_details where command = $1", [tag]);
      expect({ n: Number(r.rows[0].n), recentes: Number(r.rows[0].recentes) }).toEqual({ n: 1, recentes: 1 });
    } finally {
      await db.query("delete from cron.job_run_details where command = $1", [tag]);
    }
  });
});
