// Migration 20261214000003: índice parcial que cobre o ramo "processando e claimed_at antigo" do claim da fila de automações.
// Verifica a ESTRUTURA do índice e que o planner CONSEGUE usá-lo na consulta real do claim. Não mede desempenho nem exige um plano
// específico em produção: o uso é provado com a varredura sequencial desligada só dentro da transação do teste.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";

let db: TestDb;
const INDEX = "automation_runs_processando_claimed_idx";
const MIGRATION = readFileSync(join(process.cwd(), "supabase", "migrations", "20261214000003_automation_runs_processando_idx.sql"), "utf8");

// As consultas internas de claim_automation_runs e claim_email_marketing_runs (versões vigentes), sem o UPDATE.
const CLAIM = `select id from automation_runs where ((status = 'agendado' and due_at <= now()) or (status = 'processando' and claimed_at < now() - interval '10 minutes')) and channel is distinct from 'email' order by due_at limit 20 for update skip locked`;
const CLAIM_EMAIL = `select r.id from automation_runs r join automations a on a.id = r.automation_id where ((r.status = 'agendado' and r.due_at <= now()) or (r.status = 'processando' and r.claimed_at < now() - interval '10 minutes')) and r.channel = 'email' order by (a.kind = 'personalizada') desc, r.due_at limit 50 for update of r skip locked`;

const indexes = async () => (await db.query("select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename = 'automation_runs'")).rows as { indexname: string; indexdef: string }[];

// O plano com a varredura sequencial desligada só dentro desta transação: se o índice não casa com a consulta, o planner não tem como evitar o Seq Scan.
async function planWithoutSeqScan(sql: string) {
  await db.query("begin");
  try {
    await db.query("set local enable_seqscan = off");
    return (await db.query(`explain ${sql}`)).rows.map((r) => String(r["QUERY PLAN"])).join("\n");
  } finally {
    await db.query("rollback");
  }
}

beforeAll(async () => { db = await openDb(); }, 60000);
afterAll(async () => db?.close());

describe("índice parcial de automation_runs em 'processando'", () => {
  it("existe, é btree em claimed_at, parcial em status = 'processando', não único e válido", async () => {
    const idx = (await indexes()).find((i) => i.indexname === INDEX);
    expect(idx, "índice não encontrado").toBeDefined();
    expect(idx!.indexdef).toMatch(/ON public\.automation_runs USING btree \(claimed_at\)/);
    expect(idx!.indexdef).toMatch(/WHERE \(status = 'processando'::text\)/);
    expect(idx!.indexdef).not.toMatch(/UNIQUE/i);
    const valid = (await db.query("select indisvalid from pg_index where indexrelid = $1::regclass", [`public.${INDEX}`])).rows[0].indisvalid;
    expect(valid).toBe(true);
  });

  it("não remove nem altera os índices que já existiam (e não quebra se um índice futuro for acrescentado)", async () => {
    const all = await indexes();
    const names = all.map((i) => i.indexname);
    for (const keep of ["automation_runs_pkey", "automation_runs_due_idx", "automation_runs_client_created_idx", "automation_runs_appointment_step_idx", "automation_runs_conversation_step_idx", "automation_runs_event_idx"]) {
      expect(names, keep).toContain(keep);
    }
    expect(all.find((i) => i.indexname === "automation_runs_due_idx")!.indexdef).toMatch(/\(due_at\) WHERE \(status = 'agendado'::text\)/);
    expect(names).toContain(INDEX); // o novo convive com os de antes (sem contar quantos há: uma migration futura pode acrescentar outros)
  });

  it("a migration só cria o índice: nenhum drop, alter, update, delete nem função", () => {
    const sql = MIGRATION.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(sql).not.toMatch(/\b(drop|alter|update|delete|truncate|insert)\b/i);
    expect(sql).not.toMatch(/create (or replace )?function/i);
    expect(sql.match(/create (unique )?index/gi)).toHaveLength(1);
    expect(sql).toMatch(/create index if not exists/i); // pode ser reaplicada sem erro
    expect(sql).not.toMatch(/concurrently/i); // não roda dentro da transação da migração
  });

  it("o planner consegue usar o índice na consulta de claim_automation_runs (os dois ramos do OR ficam indexados)", async () => {
    const plan = await planWithoutSeqScan(CLAIM);
    expect(plan).toContain(INDEX);
    expect(plan).toContain("automation_runs_due_idx"); // o outro ramo segue no índice que já existia
    expect(plan).not.toMatch(/Seq Scan on automation_runs/);
  });

  it("e na de claim_email_marketing_runs", async () => {
    const plan = await planWithoutSeqScan(CLAIM_EMAIL);
    expect(plan).toContain(INDEX);
    expect(plan).toContain("automation_runs_due_idx");
    expect(plan).not.toMatch(/Seq Scan on automation_runs/);
  });
});
