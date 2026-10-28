// Migração 20261214000023 (M1): campanha de e-mail. Canal só whatsapp/email; template da própria empresa; a máquina da campanha (automations.campaign_id) é só de e-mail marketing,
// pertence à mesma empresa e não conta no limite de 20 ligadas; e o rollback.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let TA = "";
let TB = "";
const raiz = process.cwd();
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000023_campanha_email.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000023_campanha_email.down.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const erro = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const campanha = async (c: string, channel = "email") => (await db.query("insert into campaigns (client_id, name, channel) values ($1, 'Camp', $2) returning id", [c, channel])).rows[0].id as string;
const maquina = (c: string, nome: string, template: string, campanhaId: string | null = null) => db.query(
  `insert into automations (client_id, kind, name, active, managed, channels, email_template_id, audience, schedule, campaign_id)
   values ($1, 'email_marketing', $2, true, false, array['email'], $3, '{"type":"todos"}'::jsonb, '{"mode":"agora"}'::jsonb, $4)`, [c, nome, template, campanhaId]);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "EA");
  B = await company(db, "EB");
  TA = (await db.query("select id from email_templates where client_id = $1 and is_default", [A.id])).rows[0].id as string;
  TB = (await db.query("select id from email_templates where client_id = $1 and is_default", [B.id])).rows[0].id as string;
}, 90000);
afterAll(async () => db?.close());

describe("campanhas", () => {
  it("só aceita os canais whatsapp e email; o template de e-mail tem de ser da mesma empresa", async () => {
    expect(await campanha(A.id, "email")).toBeTruthy();
    expect(await erro(campanha(A.id, "sms"))).toMatch(/campaigns_channel_check|check/);
    const c = await campanha(A.id);
    await db.query("update campaigns set email_template_id = $2 where id = $1", [c, TA]);
    expect(await erro(db.query("update campaigns set email_template_id = $2 where id = $1", [c, TB]))).toMatch(/foreign key|violates/i);
  });
});

describe("máquina da campanha", () => {
  it("campaign_id só em e-mail marketing e só de campanha da mesma empresa", async () => {
    const c = await campanha(A.id);
    await db.query("begin");
    try {
      await maquina(A.id, "Campanha: ok", TA, c);
      expect((await db.query("select count(*)::int as n from automations where campaign_id = $1", [c])).rows[0].n).toBe(1);
      await db.query("savepoint s");
      expect(await erro(maquina(B.id, "Campanha: de outra empresa", TB, c))).toMatch(/foreign key|violates/i);
      await db.query("rollback to savepoint s");
      expect(await erro(db.query("insert into automations (client_id, kind, name, campaign_id) values ($1, 'encerramento', 'x', $2)", [A.id, c]))).toMatch(/automations_campaign_check|check/);
    } finally { await db.query("rollback"); }
  });
  it("apagar a campanha apaga a máquina dela", async () => {
    const c = await campanha(A.id);
    await db.query("begin");
    try {
      await maquina(A.id, "Campanha: apagar", TA, c);
      await db.query("delete from campaigns where id = $1", [c]);
      expect((await db.query("select count(*)::int as n from automations where client_id = $1 and name = 'Campanha: apagar'", [A.id])).rows[0].n).toBe(0);
    } finally { await db.query("rollback"); }
  });
  it("o limite de 20 máquinas de e-mail ligadas vale para as comuns e não conta as de campanha", async () => {
    await db.query("begin");
    try {
      for (let i = 0; i < 20; i++) await maquina(A.id, `Comum ${i}`, TA);
      const c = await campanha(A.id);
      await maquina(A.id, "Campanha: fora do limite", TA, c); // a 21ª ligada, mas de campanha: passa
      await db.query("savepoint s");
      expect(await erro(maquina(A.id, "Comum 21", TA))).toMatch(/Limite de 20/);
      await db.query("rollback to savepoint s");
    } finally { await db.query("rollback"); }
  });
});

describe("rollback", () => {
  it("a descida tira as colunas e o check, devolve o limite como era e mantém a máquina da campanha como máquina comum; subir de novo funciona", async () => {
    const c = await campanha(A.id);
    await db.query("begin");
    try {
      await maquina(A.id, "Campanha: mantida", TA, c);
      await roda(DESCIDA);
      const cols = (await db.query("select attname from pg_attribute where ((attrelid = 'public.automations'::regclass and attname = 'campaign_id') or (attrelid = 'public.campaigns'::regclass and attname = 'email_template_id')) and not attisdropped")).rows;
      expect(cols).toHaveLength(0);
      expect((await db.query("select count(*)::int as n from automations where name = 'Campanha: mantida'")).rows[0].n).toBe(1);
      await db.query("savepoint s");
      await db.query("insert into campaigns (client_id, name, channel) values ($1, 'x', 'sms')", [A.id]); // sem o check, aceita
      await db.query("rollback to savepoint s");
      await roda(SUBIDA);
      expect((await db.query("select count(*)::int as n from pg_attribute where attrelid = 'public.automations'::regclass and attname = 'campaign_id' and not attisdropped")).rows[0].n).toBe(1);
    } finally { await db.query("rollback"); }
  });
});
