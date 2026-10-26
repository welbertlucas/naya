// Pacote B, fatia 3 (migração 20261214000017): a grade de aulas (dias e horários de cada modalidade) e a data de confirmação. Leitura por quem acessa a empresa, escrita por dono, equipe Naya
// e quem tem a permissão catalogo, isolamento entre empresas, integridade e rollback.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let MOD_A = "";
const U: Record<string, string> = {};
const raiz = process.cwd();
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000017_grade_de_aulas.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000017_grade_de_aulas.down.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `GA ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
const n = async (quem: string, tabela: string, empresa = A.id) => Number((await db.as({ user: U[quem] }, `select count(*)::int as n from ${tabela} where client_id = $1`, [empresa])).rows[0].n);
const erro = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const nova = (quem: string, dia = 2) => db.as({ user: U[quem] }, "insert into class_sessions (client_id, modality_id, weekday, start_time, end_time) values ($1, $2, $3, '07:00', '08:00') returning id", [A.id, MOD_A, dia]);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "GA");
  B = await company(db, "GB");
  MOD_A = (await db.query("select id from company_modalities where client_id = $1 limit 1", [A.id])).rows[0].id as string;
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  U["gerente com catalogo"] = await entrar("Gerente", ["catalogo", "conversas"]);
  U["sem permissões"] = await entrar("Sem permissões", []);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 90000);
afterAll(async () => db?.close());

describe("leitura", () => {
  it("lê quem acessa a empresa e a equipe Naya, nas duas tabelas", async () => {
    for (const q of ["dono", "gerente com catalogo", "recepção", "sem permissões", "equipe Naya"]) {
      expect(await n(q, "class_sessions"), `${q}: aulas`).toBe(1);
      expect(await n(q, "class_schedule_confirmations"), `${q}: confirmação`).toBe(1);
    }
  });
  it("isolamento entre empresas e anon sem acesso", async () => {
    for (const t of ["class_sessions", "class_schedule_confirmations"]) {
      expect(await n("dono de outra empresa", t, A.id), t).toBe(0);
      expect(await n("dono", t, B.id), t).toBe(0);
      expect(await erro(db.as("anon", `select count(*) from ${t}`)), t).toMatch(/permission denied/);
    }
  });
  it("RLS ligada com duas policies (ver e alterar), só para authenticated, nas duas tabelas", async () => {
    for (const t of ["class_sessions", "class_schedule_confirmations"]) {
      const r = (await db.query("select policyname, cmd, roles::text as roles from pg_policies where tablename = $1 order by policyname", [t])).rows;
      expect(r, t).toEqual([{ policyname: "alterar", cmd: "ALL", roles: "{authenticated}" }, { policyname: "ver", cmd: "SELECT", roles: "{authenticated}" }]);
      expect((await db.query("select relrowsecurity from pg_class where relname = $1", [t])).rows[0].relrowsecurity, t).toBe(true);
    }
  });
});

describe("escrita: dono ou gerente com catalogo montam a grade", () => {
  it("dono, gerente com catalogo e equipe Naya criam, editam e apagam horários", async () => {
    for (const q of ["dono", "gerente com catalogo", "equipe Naya"]) {
      expect((await nova(q)).rowCount, `${q}: insert`).toBe(1);
      const id = (await db.query("insert into class_sessions (client_id, modality_id, weekday, start_time, end_time) values ($1, $2, 3, '19:00', '20:00') returning id", [A.id, MOD_A])).rows[0].id as string;
      expect((await db.as({ user: U[q] }, "update class_sessions set start_time = '19:30', end_time = '20:30', instructor = 'Ana', note = 'sala 2', active = false where id = $1 returning id", [id])).rowCount, `${q}: update`).toBe(1);
      expect((await db.as({ user: U[q] }, "delete from class_sessions where id = $1", [id])).rowCount, `${q}: delete`).toBe(1);
      await db.query("delete from class_sessions where id = $1", [id]);
      expect((await db.as({ user: U[q] }, "insert into class_schedule_confirmations (client_id) values ($1) on conflict (client_id) do update set confirmed_at = now() returning client_id", [A.id])).rowCount, `${q}: confirmar`).toBe(1);
    }
  });
  it("recepção e quem não tem catalogo não gravam, nem editam, nem apagam, nem confirmam", async () => {
    for (const q of ["recepção", "sem permissões"]) {
      expect(await erro(nova(q, 4)), `${q}: insert`).toMatch(/row-level security/);
      expect((await db.as({ user: U[q] }, "update class_sessions set note = 'x' where client_id = $1", [A.id])).rowCount, `${q}: update`).toBe(0);
      expect((await db.as({ user: U[q] }, "delete from class_sessions where client_id = $1", [A.id])).rowCount, `${q}: delete`).toBe(0);
      expect((await db.as({ user: U[q] }, "update class_schedule_confirmations set confirmed_at = now() where client_id = $1", [A.id])).rowCount, `${q}: confirmar`).toBe(0);
    }
  });
  it("o dono de outra empresa não grava nada aqui", async () => {
    expect(await erro(nova("dono de outra empresa", 5))).toMatch(/row-level security/);
    expect((await db.as({ user: U["dono de outra empresa"] }, "delete from class_sessions where client_id = $1", [A.id])).rowCount).toBe(0);
  });
});

describe("integridade", () => {
  const tenta = async (sql: string, params: unknown[] = []) => {
    await db.query("begin");
    try { await db.query(sql, params); return ""; } catch (e) { return (e as Error).message; } finally { await db.query("rollback"); }
  };
  const base = "insert into class_sessions (client_id, modality_id, weekday, start_time, end_time";
  it("dia da semana de 0 a 6, fim depois do início, textos curtos", async () => {
    expect(await tenta(`${base}) values ($1, $2, 7, '07:00', '08:00')`, [A.id, MOD_A])).toMatch(/check/i);
    expect(await tenta(`${base}) values ($1, $2, -1, '07:00', '08:00')`, [A.id, MOD_A])).toMatch(/check/i);
    expect(await tenta(`${base}) values ($1, $2, 2, '08:00', '08:00')`, [A.id, MOD_A])).toMatch(/class_sessions_horario/);
    expect(await tenta(`${base}) values ($1, $2, 2, '09:00', '08:00')`, [A.id, MOD_A])).toMatch(/class_sessions_horario/);
    expect(await tenta(`${base}, instructor) values ($1, $2, 2, '07:00', '08:00', $3)`, [A.id, MOD_A, "i".repeat(81)])).toMatch(/check/i);
    expect(await tenta(`${base}, note) values ($1, $2, 2, '07:00', '08:00', $3)`, [A.id, MOD_A, "n".repeat(201)])).toMatch(/check/i);
    expect(await tenta(`${base}, instructor, note) values ($1, $2, 2, '07:00', '08:00', $3, $4)`, [A.id, MOD_A, "i".repeat(80), "n".repeat(200)])).toBe("");
  });
  it("a mesma aula (modalidade, dia e início) só uma vez; outro horário ou outro dia convive", async () => {
    await db.query("begin");
    try {
      await db.query(`${base}) values ($1, $2, 5, '10:00', '11:00')`, [A.id, MOD_A]);
      await db.query("savepoint s");
      expect(await erro(db.query(`${base}) values ($1, $2, 5, '10:00', '11:30')`, [A.id, MOD_A]))).toMatch(/class_sessions_unica_idx|duplicate/);
      await db.query("rollback to savepoint s");
      await db.query(`${base}) values ($1, $2, 5, '11:00', '12:00')`, [A.id, MOD_A]);
      await db.query(`${base}) values ($1, $2, 6, '10:00', '11:00')`, [A.id, MOD_A]);
    } finally { await db.query("rollback"); }
  });
  it("apagar a modalidade leva os horários dela; apagar a empresa leva tudo (cascata)", async () => {
    const C = await company(db, "GC");
    await db.query("begin");
    try {
      const m = (await db.query("select id from company_modalities where client_id = $1 limit 1", [C.id])).rows[0].id as string;
      expect(Number((await db.query("select count(*)::int as n from class_sessions where modality_id = $1", [m])).rows[0].n)).toBe(1);
      await db.query("delete from company_modalities where id = $1", [m]);
      expect(Number((await db.query("select count(*)::int as n from class_sessions where client_id = $1", [C.id])).rows[0].n)).toBe(0);
      await db.query("delete from clients where id = $1", [C.id]);
      expect(Number((await db.query("select count(*)::int as n from class_schedule_confirmations where client_id = $1", [C.id])).rows[0].n)).toBe(0);
    } finally { await db.query("rollback"); }
  });
  it("uma aula não pode apontar para a modalidade de outra empresa (a ligação confere o client_id)", async () => {
    await db.query("begin");
    try {
      expect(await erro(db.query("insert into class_sessions (client_id, modality_id, weekday, start_time, end_time) values ($1, $2, 1, '07:00', '08:00')", [B.id, MOD_A]))).toMatch(/class_sessions_modality_id_fkey_tenant|foreign key/);
    } finally { await db.query("rollback"); }
    expect(await erro(db.as({ user: U["dono de outra empresa"] }, "insert into class_sessions (client_id, modality_id, weekday, start_time, end_time) values ($1, $2, 1, '07:00', '08:00')", [A.id, MOD_A]))).toMatch(/row-level security/);
  });
});

describe("rollback", () => {
  it("a descida remove as duas tabelas e subir de novo restaura as quatro policies", async () => {
    await db.query("begin");
    try {
      await roda(DESCIDA);
      expect((await db.query("select to_regclass('public.class_sessions') as a, to_regclass('public.class_schedule_confirmations') as b")).rows[0]).toEqual({ a: null, b: null });
      await roda(SUBIDA);
      expect(Number((await db.query("select count(*)::int as n from pg_policies where tablename in ('class_sessions', 'class_schedule_confirmations')")).rows[0].n)).toBe(4);
    } finally { await db.query("rollback"); }
  });
});
