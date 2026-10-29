// Migração 20261214000025 (H5 e H6): a máquina "Ativos sem passagem" nasce com o conector, desligada e de sistema; ligar marca o dia em absence_since; o passo tem de 3 a 90 dias e texto;
// ninguém cria nem promove a máquina pela sessão; uma só execução por ausência; e o rollback.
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
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000025_evo_ativos_sem_passagem.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000025_evo_ativos_sem_passagem.down.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const erro = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const maquina = async (cliente: string) => (await db.query("select id, active, managed, name, steps from automations where client_id = $1 and kind = 'ativos_sem_passagem'", [cliente])).rows;
const desde = async (cliente: string) => (await db.query("select absence_since::text as d from evo_connectors where client_id = $1", [cliente])).rows[0]?.d ?? null;
const hojeSP = async () => (await db.query("select (now() at time zone 'America/Sao_Paulo')::date::text as d")).rows[0].d as string;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "AA");
  B = await company(db, "AB");
  SEM_EVO = (await db.query("insert into clients (name, slug) values ('Sem EVO', $1) returning id", [`sem-evo-${randomUUID().slice(0, 8)}`])).rows[0].id as string;
}, 90000);
afterAll(async () => db?.close());

describe("nasce com o conector", () => {
  it("uma máquina por empresa com EVO, de sistema, desligada, com o texto e os 14 dias padrão; empresa sem EVO não tem", async () => {
    const [m] = await maquina(A.id);
    expect(m).toMatchObject({ active: false, managed: true, name: "Ativos sem passagem (EVO)" });
    const steps = m.steps as { days: number; text: string }[];
    expect(steps).toHaveLength(1);
    expect(steps[0].days).toBe(14);
    expect(steps[0].text).toContain("{primeiro_nome}");
    expect(steps[0].text).toContain("{dias}");
    expect(await maquina(SEM_EVO)).toEqual([]);
    expect(await desde(A.id)).toBeNull();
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
  it("o dono liga e desliga pela sessão; outra empresa e recepção não", async () => {
    const [{ id }] = await maquina(A.id);
    for (const v of [true, false]) expect((await db.as({ user: A.owner }, "update automations set active = $2 where id = $1", [id, v])).rowCount, String(v)).toBe(1);
    expect((await db.as({ user: B.owner }, "update automations set active = true where id = $1", [id])).rowCount).toBe(0);
    expect((await db.as({ user: A.reception }, "update automations set active = true where id = $1", [id])).rowCount).toBe(0);
    expect((await maquina(A.id))[0].active).toBe(false);
  });
  it("ligar marca o dia de hoje (fuso da empresa) em absence_since; desligar e editar não mexem; religar atualiza; outra empresa não muda", async () => {
    const [{ id }] = await maquina(A.id);
    await db.query("begin");
    try {
      await db.query("update evo_connectors set absence_since = '2026-01-01' where client_id = $1", [A.id]);
      await db.query("update automations set active = true where id = $1", [id]);
      expect(await desde(A.id)).toBe(await hojeSP());
      await db.query("update evo_connectors set absence_since = '2026-01-02' where client_id = $1", [A.id]);
      await db.query("update automations set active = false where id = $1", [id]);
      expect(await desde(A.id)).toBe("2026-01-02");
      await db.query("update automations set name = name where id = $1", [id]);
      expect(await desde(A.id)).toBe("2026-01-02");
      await db.query("update automations set active = true where id = $1", [id]);
      expect(await desde(A.id)).toBe(await hojeSP());
      expect(await desde(B.id)).toBeNull();
    } finally { await db.query("rollback"); }
  });
  it("ninguém grava o dia pela sessão (evo_connectors é só do servidor)", async () => {
    expect((await db.as({ user: A.owner }, "update evo_connectors set absence_since = '2020-01-01' where client_id = $1", [A.id])).rowCount).toBe(0);
  });
});

describe("integridade", () => {
  it("a sessão não cria a máquina (nem como comum) e não promove outra a de sistema", async () => {
    for (const managed of [true, false]) {
      expect(await erro(db.as({ user: A.owner }, `insert into automations (client_id, kind, name, managed, steps) values ($1, 'ativos_sem_passagem', 'x', ${managed}, '[{"text":"oi","days":14}]'::jsonb)`, [A.id]))).toMatch(/row-level security|permission denied|check|duplicate/);
    }
  });
  it("o texto vai de 1 a 1000 caracteres e os dias de 3 a 90; passos demais ou de menos, dias ou texto de outro tipo e os outros campos são recusados", async () => {
    const [{ id }] = await maquina(A.id);
    const tenta = (steps: string) => erro(db.query("update automations set steps = $2::jsonb where id = $1", [id, steps]));
    expect(await tenta('[{"text":"Oi {dias}","days":3}]')).toBe("");
    expect(await tenta('[{"text":"Oi","days":90}]')).toBe("");
    for (const ruim of [
      '[{"text":"Oi","days":2}]', '[{"text":"Oi","days":91}]', '[{"text":"Oi","days":"14"}]', '[{"text":"Oi","days":14.5}]', '[{"text":"Oi"}]', '[{"days":14}]',
      '[{"text":"   ","days":14}]', `[{"text":"${"a".repeat(1001)}","days":14}]`, '[]', '[{"text":"Oi","days":14},{"text":"Dois","days":14}]', '{"text":"Oi","days":14}',
    ]) expect(await tenta(ruim), ruim.slice(0, 40)).toMatch(/check/);
    await db.query("update automations set steps = $2::jsonb where id = $1", [id, '[{"text":"Oi, {primeiro_nome}! Faz {dias} dias.","days":14}]']);
    for (const set of ["stop_when = array['respondeu']", "cooldown_days = 3"]) expect(await erro(db.query(`update automations set ${set} where id = $1`, [id])), set).toMatch(/check/);
  });
  it("não pode ser apagada com a empresa existindo", async () => {
    const [{ id }] = await maquina(A.id);
    expect(await erro(db.query("delete from automations where id = $1", [id]))).toMatch(/não pode ser excluída/);
  });
});

describe("uma execução por ausência", () => {
  it("a mesma ausência (mesma data de última passagem) não gera duas execuções; uma nova passagem seguida de nova ausência gera outra", async () => {
    const [{ id }] = await maquina(A.id);
    const contato = A.ids.contact;
    const run = (chave: string) => db.query(
      "insert into automation_runs (client_id, automation_id, contact_id, step, due_at, status, channel, event_key) values ($1, $2, $3, 0, now(), 'agendado', 'whatsapp', $4)", [A.id, id, contato, chave]);
    await db.query("begin");
    try {
      await run("ausencia:2026-10-01");
      await db.query("savepoint s");
      expect(await erro(run("ausencia:2026-10-01"))).toMatch(/duplicate|unique/);
      await db.query("rollback to savepoint s");
      await run("ausencia:2026-10-20"); // o aluno passou de novo em 20/10 e ficou ausente outra vez
      expect(Number((await db.query("select count(*)::int as n from automation_runs where automation_id = $1", [id])).rows[0].n)).toBe(2);
    } finally { await db.query("rollback"); }
  });
});

describe("rollback", () => {
  it("a descida remove gatilhos, máquinas, o dia e o tipo; subir de novo recria a máquina das empresas com EVO", async () => {
    await db.query("begin");
    try {
      await roda(DESCIDA);
      expect(Number((await db.query("select count(*)::int as n from automations where kind = 'ativos_sem_passagem'")).rows[0].n)).toBe(0);
      expect(Number((await db.query("select count(*)::int as n from information_schema.columns where table_name = 'evo_connectors' and column_name = 'absence_since'")).rows[0].n)).toBe(0);
      await db.query("savepoint s");
      expect(await erro(db.query("insert into automations (client_id, kind, name, managed, steps) values ($1, 'ativos_sem_passagem', 'x', true, '[{\"text\":\"oi\",\"days\":14}]'::jsonb)", [A.id]))).toMatch(/check/);
      await db.query("rollback to savepoint s");
      await roda(SUBIDA);
      expect(await maquina(A.id)).toHaveLength(1);
      expect(await maquina(SEM_EVO)).toHaveLength(0);
    } finally { await db.query("rollback"); }
  });
});
