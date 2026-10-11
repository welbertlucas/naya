// Migration 20261210000001_follow_up_sistema aplicada SOBRE dados do estado anterior (PGlite com as migrações até a anterior):
// o backfill cria exatamente uma máquina de sistema por empresa, desligada; a linha antiga de demonstração (mesmo tipo, não gerenciada,
// ativa) não é tocada nem confundida com a nova; rodar o arquivo de novo não duplica; e ligar a máquina não dispara nada retroativo.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openPgliteBefore, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

const MIGRATION = "20261210000001_follow_up_sistema.sql";
const SQL = readFileSync(join(process.cwd(), "supabase", "migrations", MIGRATION), "utf8");
const LEGACY_STEPS = [{ text: "Oi, {nome}! Ficou alguma dúvida?", after_hours: 24 }, { text: "Ainda temos horários essa semana.", after_hours: 72 }];

let db: TestDb;
let X: Company; // com a linha antiga de demonstração
let Y: Company;
let legacyId: string;
let closedBefore: string; // conversa já encerrada ANTES da migração
const n = async (sql: string, p: unknown[] = []) => Number((await db.query(sql, p)).rows[0].n);
const managedOf = async (c: Company) => (await db.query("select * from automations where client_id = $1 and kind = 'lead_sem_agendamento' and managed", [c.id])).rows;

beforeAll(async () => {
  db = await openPgliteBefore(MIGRATION);
  X = await company(db, "MX"); Y = await company(db, "MY");
  legacyId = String((await db.query("insert into automations (client_id, kind, name, active, steps) values ($1, 'lead_sem_agendamento', 'Quem pediu preço e não agendou', true, $2) returning id", [X.id, JSON.stringify(LEGACY_STEPS)])).rows[0].id);
  closedBefore = String((await db.query("insert into conversations (client_id, contact_id, channel_id, status) values ($1, $2, $3, 'encerrada') returning id", [X.id, X.ids.contact, X.ids.channel])).rows[0].id);
  await db.exec!(SQL);
}, 90000);
afterAll(async () => db?.close());

describe("migração sobre dados existentes", () => {
  it("antes da migração não existia máquina de sistema deste tipo; agora cada empresa tem exatamente uma, desligada, com 1/3/7", async () => {
    for (const c of [X, Y]) {
      const rows = await managedOf(c);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ active: false, managed: true, cooldown_days: 30, stop_when: ["respondeu", "agendamento_mudou"] });
      expect((rows[0].steps as { days: number }[]).map((s) => s.days)).toEqual([1, 3, 7]);
    }
  });
  it("a linha antiga de demonstração continua exatamente como estava (ativa, não gerenciada, passos antigos) e é outra linha", async () => {
    const old = (await db.query("select * from automations where id = $1", [legacyId])).rows[0];
    expect(old).toMatchObject({ managed: false, active: true, name: "Quem pediu preço e não agendou" });
    expect(old.steps).toEqual(LEGACY_STEPS);
    expect((await managedOf(X))[0].id).not.toBe(legacyId);
    expect(await n("select count(*) n from automations where client_id = $1 and kind = 'lead_sem_agendamento'", [X.id])).toBe(2);
  });
  it("rodar a migração de novo (ou criar a máquina de novo) não duplica nem altera o que já existe", async () => {
    const before = (await managedOf(X))[0];
    await db.exec!(SQL);
    for (const c of [X, Y]) expect(await managedOf(c)).toHaveLength(1);
    expect((await managedOf(X))[0].id).toBe(before.id);
    // o gatilho de criação por empresa respeita a mesma regra: segunda tentativa para a mesma empresa não duplica
    await db.query("insert into automations (client_id, kind, name, active, managed, steps) values ($1, 'lead_sem_agendamento', 'de novo', false, true, $2) on conflict do nothing", [X.id, JSON.stringify([{ days: 1, text: "x" }])]);
    expect(await managedOf(X)).toHaveLength(1);
  });
  it("empresa criada DEPOIS da migração também nasce com a máquina (gatilho em clients)", async () => {
    const Z = await company(db, "MZ");
    expect(await managedOf(Z)).toHaveLength(1);
  });
  it("ligar a máquina não dispara nada retroativo: a conversa que já estava encerrada continua sem execuções", async () => {
    await db.query("update automations set active = true where client_id = $1 and kind = 'lead_sem_agendamento' and managed", [X.id]);
    expect(await n("select count(*) n from automation_runs r join automations a on a.id = r.automation_id where r.conversation_id = $1 and a.kind = 'lead_sem_agendamento'", [closedBefore])).toBe(0);
    expect(await n("select count(*) n from automation_runs r join automations a on a.id = r.automation_id where r.client_id = $1 and a.kind = 'lead_sem_agendamento'", [X.id])).toBe(0);
    // só o encerramento NOVO, depois de ligada, cria a sequência; e a linha antiga nunca recebe execução
    const c2 = await db.query("insert into contacts (client_id, name) values ($1, 'Novo lead') returning id", [X.id]);
    const conv = String((await db.query("insert into conversations (client_id, contact_id, channel_id, status) values ($1, $2, $3, 'ia') returning id", [X.id, c2.rows[0].id, X.ids.channel])).rows[0].id);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    expect(await n("select count(*) n from automation_runs r join automations a on a.id = r.automation_id where r.conversation_id = $1 and a.kind = 'lead_sem_agendamento'", [conv])).toBe(3); // (o NPS, outra máquina, cria a tarefa dele à parte)
    expect(await n("select count(*) n from automation_runs where automation_id = $1", [legacyId])).toBe(0);
  });
  it("a migração não apaga nada: sem delete, truncate nem drop de tabela/coluna (só troca a constraint e as funções que ela mesma cria)", () => {
    const code = SQL.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/\bdelete\s+from\b|\btruncate\b|\bdrop\s+table\b|\bdrop\s+column\b/i);
    expect((code.match(/\binsert\s+into\s+public\.automations\b/gi) ?? []).length).toBe(1); // o único insert de dados é o backfill, protegido por "not exists"
  });
});
