// Máquina "Cobrança recusada (EVO)" (migração 20261214000021, decisões G1 e G2): nasce com o conector, desligada e de sistema; ligar marca o dia do corte
// nos conectores da empresa; ninguém cria nem promove a máquina pela sessão; ela não aceita passos; e o rollback.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let SEM_EVO = "";
const raiz = process.cwd();
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000021_evo_maquina_cobranca.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000021_evo_maquina_cobranca.down.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const DESCIDA_AUSENCIA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000025_evo_ativos_sem_passagem.down.sql"), "utf8"); // a máquina Ativos sem passagem usa a lista de tipos desta migration: desce antes
const erro = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const maquina = async (cliente: string) => (await db.query("select id, active, managed, name, steps from automations where client_id = $1 and kind = 'cobranca_evo'", [cliente])).rows;
const corte = async (cliente: string) => (await db.query("select charge_since::text as d from evo_connectors where client_id = $1", [cliente])).rows[0]?.d ?? null;
const hojeSP = async () => (await db.query("select (now() at time zone 'America/Sao_Paulo')::date::text as d")).rows[0].d as string;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "MA");
  B = await company(db, "MB");
  SEM_EVO = (await db.query("insert into clients (name, slug) values ('Sem EVO', $1) returning id", [`sem-evo-${randomUUID().slice(0, 8)}`])).rows[0].id as string;
}, 90000);
afterAll(async () => db?.close());

describe("nasce com o conector", () => {
  it("uma máquina por empresa com EVO, de sistema, desligada, sem passos; empresa sem EVO não tem", async () => {
    expect(await maquina(A.id)).toEqual([expect.objectContaining({ active: false, managed: true, name: "Cobrança recusada (EVO)", steps: [] })]);
    expect(await maquina(SEM_EVO)).toEqual([]);
    expect(await corte(A.id)).toBeNull();
  });
  it("um segundo conector na mesma empresa não cria outra máquina", async () => {
    await db.query("begin");
    try {
      const ep = (await db.query("insert into integration_endpoints (client_id, name, kind) values ($1, 'EVO 2', 'evo') returning id", [A.id])).rows[0].id;
      await db.query("insert into evo_connectors (client_id, endpoint_id, start_date) values ($1, $2, '2026-11-01')", [A.id, ep]);
      expect(await maquina(A.id)).toHaveLength(1);
    } finally { await db.query("rollback"); }
  });
});

describe("ligar e desligar", () => {
  it("o dono pode ligar e desligar pela sessão", async () => {
    const [{ id }] = await maquina(A.id);
    for (const v of [true, false]) expect((await db.as({ user: A.owner }, "update automations set active = $2 where id = $1", [id, v])).rowCount, String(v)).toBe(1);
  });
  it("ligar: o corte vira o dia de hoje no fuso da empresa; desligar não mexe no corte; religar atualiza; outra empresa não muda", async () => {
    const [{ id }] = await maquina(A.id);
    await db.query("begin");
    try {
      await db.query("update evo_connectors set charge_since = '2026-01-01' where client_id = $1", [A.id]);
      await db.query("update automations set active = true where id = $1", [id]);
      expect(await corte(A.id)).toBe(await hojeSP());
      await db.query("update evo_connectors set charge_since = '2026-01-02' where client_id = $1", [A.id]);
      await db.query("update automations set active = false where id = $1", [id]);
      expect(await corte(A.id)).toBe("2026-01-02");
      await db.query("update automations set name = name where id = $1", [id]); // continuar desligada não mexe
      expect(await corte(A.id)).toBe("2026-01-02");
      await db.query("update automations set active = true where id = $1", [id]);
      expect(await corte(A.id)).toBe(await hojeSP());
      expect(await corte(B.id)).toBeNull();
    } finally { await db.query("rollback"); }
  });
  it("outra empresa e quem não tem acesso às máquinas não ligam", async () => {
    const [{ id }] = await maquina(A.id);
    expect((await db.as({ user: B.owner }, "update automations set active = true where id = $1", [id])).rowCount).toBe(0);
    expect((await db.as({ user: A.reception }, "update automations set active = true where id = $1", [id])).rowCount).toBe(0);
    expect((await maquina(A.id))[0].active).toBe(false);
  });
  it("ninguém grava o corte pela sessão", async () => {
    expect((await db.as({ user: A.owner }, "update evo_connectors set charge_since = '2020-01-01' where client_id = $1", [A.id])).rowCount).toBe(0);
  });
});

describe("integridade", () => {
  it("a sessão não cria a máquina, nem como comum, e não promove outra a de sistema", async () => {
    expect(await erro(db.as({ user: A.owner }, "insert into automations (client_id, kind, name, managed) values ($1, 'cobranca_evo', 'x', true)", [A.id]))).toMatch(/row-level security|permission denied|check/);
    expect(await erro(db.as({ user: A.owner }, "insert into automations (client_id, kind, name, managed) values ($1, 'cobranca_evo', 'x', false)", [A.id]))).toMatch(/row-level security|permission denied|check/);
  });
  it("não aceita passos, pesquisa ou parar-quando; não pode ser apagada com a empresa existindo", async () => {
    const [{ id }] = await maquina(A.id);
    for (const set of [`steps = '[{"text":"oi"}]'::jsonb`, "stop_when = array['respondeu']", "cooldown_days = 3"]) {
      expect(await erro(db.query(`update automations set ${set} where id = $1`, [id])), set).toMatch(/check/);
    }
    expect(await erro(db.query("delete from automations where id = $1", [id]))).toMatch(/não pode ser excluída/);
  });
});

describe("rollback", () => {
  it("a descida remove gatilhos, máquinas, corte e o tipo; subir de novo recria a máquina das empresas com EVO", async () => {
    await db.query("begin");
    try {
      await roda(DESCIDA_AUSENCIA);
      await roda(DESCIDA);
      expect((await db.query("select count(*)::int as n from automations where kind = 'cobranca_evo'")).rows[0].n).toBe(0);
      expect((await db.query("select count(*)::int as n from information_schema.columns where table_name = 'evo_connectors' and column_name = 'charge_since'")).rows[0].n).toBe(0);
      await db.query("savepoint s");
      expect(await erro(db.query("insert into automations (client_id, kind, name) values ($1, 'cobranca_evo', 'x')", [A.id]))).toMatch(/check/);
      await db.query("rollback to savepoint s");
      await roda(SUBIDA);
      expect(await maquina(A.id)).toHaveLength(1);
      expect(await maquina(SEM_EVO)).toHaveLength(0);
    } finally { await db.query("rollback"); }
  });
});
