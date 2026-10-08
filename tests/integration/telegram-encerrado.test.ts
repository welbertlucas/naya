// Migration 20261205000007_telegram_encerrado: o Telegram sai das regras do banco SEM apagar histórico. (a) estado final: nada novo de Telegram entra;
// (b) migração sobre dados do estado ANTERIOR (PGlite com as migrações até a 000006): histórico intacto, máquinas com Telegram arquivadas, canais legados.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, openPgliteBefore, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

const MIGRATION = "20261205000007_telegram_encerrado.sql";
const SQL = readFileSync(join(process.cwd(), "supabase", "migrations", MIGRATION), "utf8");
const STEP = JSON.stringify([{ delay_minutes: 0, text: "oi" }]);
const machine = (db: TestDb, c: Company, name: string, channels: string[], steps = STEP, extra = "") =>
  db.query(`insert into automations (client_id, kind, name, trigger_event, layer, channels, steps, active${extra ? ", archived_at" : ""}) values ($1, 'personalizada', $2, 'faltou', 'depois', $3, $4, false${extra ? ", now()" : ""}) returning id`, [c.id, name, channels, steps]);

describe("estado final: nada novo de Telegram entra", () => {
  let db: TestDb;
  let A: Company;
  beforeAll(async () => { db = await openDb(); A = await company(db, "TG"); }, 60000);
  afterAll(async () => db?.close());

  it("canal Telegram novo é recusado; os outros tipos seguem aceitos", async () => {
    expect(await rejects(db.query("insert into channels (client_id, kind, name, external_id) values ($1, 'telegram', 'Telegram', 'tg-novo')", [A.id]))).toMatch(/channels_kind_check|check/i);
    for (const kind of ["whatsapp", "whatsapp_gateway", "instagram", "messenger"]) {
      await db.query("insert into channels (client_id, kind, name, external_id) values ($1, $2, 'ok', $3)", [A.id, kind, `${kind}-${Date.now()}`]);
    }
  });
  it("máquina com Telegram no canal ou no passo é recusada; WhatsApp e e-mail seguem valendo", async () => {
    expect(await rejects(machine(db, A, "tg1", ["telegram"]))).toMatch(/check|violates/i);
    expect(await rejects(machine(db, A, "tg2", ["whatsapp", "telegram"]))).toMatch(/check|violates/i);
    expect(await rejects(machine(db, A, "tg3", ["whatsapp"], JSON.stringify([{ delay_minutes: 0, text: "a", channels: ["telegram"] }])))).toMatch(/dentro dos canais da máquina|WhatsApp ou E-mail|check/i);
    expect((await machine(db, A, "wa", ["whatsapp"])).rows[0].id).toBeTruthy();
  });
  it("execução (automation_runs) com canal Telegram é recusada", async () => {
    const m = String((await machine(db, A, "wa-runs", ["whatsapp"])).rows[0].id);
    expect(await rejects(db.query("insert into automation_runs (client_id, automation_id, contact_id, step, due_at, channel, event_key) values ($1, $2, $3, 0, now(), 'telegram', 'k')", [A.id, m, A.ids.contact]))).toMatch(/automation_runs_canal_check|check/i);
    await db.query("insert into automation_runs (client_id, automation_id, contact_id, step, due_at, channel, event_key) values ($1, $2, $3, 0, now(), 'whatsapp', 'k')", [A.id, m, A.ids.contact]);
  });
  it("as três regras ficam NOT VALID de propósito (o histórico não é revalidado) e a migração não apaga nada", async () => {
    expect(SQL).toMatch(/channels_kind_check[\s\S]*not valid;/i);
    const code = SQL.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect((code.match(/\bnot valid\b/gi) ?? []).length).toBe(3);
    expect(code).not.toMatch(/\bdelete\s+from\b|\btruncate\b|\bdrop\s+table\b|\bdrop\s+column\b/i);
    if (db.kind === "pglite" || db.kind === "supabase") {
      const r = (await db.query("select conname, convalidated from pg_constraint where conname in ('channels_kind_check','automations_personalizada_check','automation_runs_canal_check') order by conname")).rows;
      expect(r.map((x) => [x.conname, x.convalidated])).toEqual([["automation_runs_canal_check", false], ["automations_personalizada_check", false], ["channels_kind_check", false]]);
    }
  });
});

describe("migração sobre dados do estado anterior (histórico preservado)", () => {
  let db: TestDb;
  let C: Company;
  const ids: Record<string, string> = {};
  const n = async (sql: string, p: unknown[] = []) => Number((await db.query(sql, p)).rows[0].n);
  beforeAll(async () => {
    db = await openPgliteBefore(MIGRATION);
    C = await company(db, "LEG");
    ids.tg = String((await db.query("insert into channels (client_id, kind, name, external_id, status) values ($1, 'telegram', 'Bot', 'tg-legado', 'conectado') returning id", [C.id])).rows[0].id);
    ids.demo = String((await db.query("insert into channels (client_id, kind, name, external_id, status) values ($1, 'telegram', 'Demo', 'demo-tg-legado', 'conectado') returning id", [C.id])).rows[0].id);
    ids.conv = String((await db.query("insert into conversations (client_id, contact_id, channel_id) values ($1, $2, $3) returning id", [C.id, C.ids.contact, ids.tg])).rows[0].id);
    for (const t of ["oi", "tudo bem?"]) await db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, body, created_at) values ($1, $2, $3, 'in', 'contato', $4, now())", [C.id, ids.conv, ids.tg, t]);
    await db.query("insert into contact_identities (client_id, contact_id, channel_kind, external_id) values ($1, $2, 'telegram', 'tg-99')", [C.id, C.ids.contact]);
    ids.mOn = String((await machine(db, C, "ligada", ["telegram"])).rows[0].id);
    await db.query("update automations set active = true where id = $1", [ids.mOn]);
    ids.mMix = String((await machine(db, C, "mista arquivada", ["whatsapp", "telegram"], JSON.stringify([{ delay_minutes: 0, text: "a", channels: ["telegram"] }]), "arq")).rows[0].id);
    ids.mWa = String((await machine(db, C, "só whatsapp", ["whatsapp"])).rows[0].id);
    await db.query("update automations set active = true where id = $1", [ids.mWa]);
    await db.query("insert into automation_runs (client_id, automation_id, contact_id, step, due_at, channel, event_key, status) values ($1, $2, $3, 0, now(), 'telegram', 'k1', 'enviado')", [C.id, ids.mOn, C.ids.contact]);
  }, 90000);
  afterAll(async () => db?.close());

  it("antes: tudo aceito; depois de aplicar, o histórico está intacto (contagens idênticas)", async () => {
    const snap = async () => ({
      canais: await n("select count(*)::int n from channels where kind = 'telegram' and client_id = $1", [C.id]),
      conversas: await n("select count(*)::int n from conversations where channel_id = $1", [ids.tg]),
      mensagens: await n("select count(*)::int n from messages where channel_id = $1", [ids.tg]),
      identidades: await n("select count(*)::int n from contact_identities where channel_kind = 'telegram' and client_id = $1", [C.id]),
      execucoes: await n("select count(*)::int n from automation_runs where channel = 'telegram' and client_id = $1", [C.id]),
      maquinas: await n("select count(*)::int n from automations where client_id = $1 and kind = 'personalizada'", [C.id]),
    });
    const before = await snap();
    expect(before).toEqual({ canais: 2, conversas: 1, mensagens: 2, identidades: 1, execucoes: 1, maquinas: 3 });
    await db.exec!(SQL);
    expect(await snap()).toEqual(before);
  });
  it("canais Telegram ficam como legados (desconectados, marcados) e os dados continuam consultáveis", async () => {
    const rows = (await db.query("select status, settings from channels where kind = 'telegram' and client_id = $1", [C.id])).rows;
    expect(rows).toHaveLength(2);
    for (const r of rows) { expect(r.status).toBe("desconectado"); expect(r.settings).toMatchObject({ legacy: true, legacy_reason: "telegram_encerrado" }); }
    const msgs = (await db.query("select body from messages where conversation_id = $1 order by id", [ids.conv])).rows.map((r) => r.body);
    expect(msgs).toEqual(["oi", "tudo bem?"]);
  });
  it("máquinas com Telegram: desligadas e arquivadas (existem, não rodam); a só-WhatsApp não é tocada", async () => {
    const m = async (id: string) => (await db.query("select active, archived_at is not null as arquivada from automations where id = $1", [id])).rows[0];
    expect(await m(ids.mOn)).toEqual({ active: false, arquivada: true });
    expect(await m(ids.mMix)).toEqual({ active: false, arquivada: true });
    expect(await m(ids.mWa)).toEqual({ active: true, arquivada: false });
  });
  it("depois da migração nada novo de Telegram entra, e o histórico fica congelado (linhas antigas não aceitam alteração)", async () => {
    expect(await rejects(db.query("insert into channels (client_id, kind, name, external_id) values ($1, 'telegram', 'x', 'tg-pos')", [C.id]))).toMatch(/check/i);
    expect(await rejects(machine(db, C, "nova", ["telegram"]))).toMatch(/check|violates/i);
    expect(await rejects(db.query("update automations set active = true where id = $1", [ids.mOn]))).toMatch(/check|arquivada|violates/i); // religar não dá
    expect(await rejects(db.query("update channels set name = 'outro' where id = $1", [ids.tg]))).toMatch(/check/i);
    expect(await n("select count(*)::int n from messages where channel_id = $1", [ids.tg])).toBe(2);
  });
  it("aplicar a migração de novo não quebra nem apaga nada (idempotente)", async () => {
    await db.exec!(SQL);
    expect(await n("select count(*)::int n from channels where kind = 'telegram' and client_id = $1", [C.id])).toBe(2);
    expect(await n("select count(*)::int n from messages where channel_id = $1", [ids.tg])).toBe(2);
  });
});
