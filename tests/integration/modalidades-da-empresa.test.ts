// Pacote B, fatia 2 (migração 20261214000016): as modalidades de cada empresa. Leitura por quem acessa a empresa, escrita por dono, equipe Naya e quem tem a permissão catalogo
// (a mesma regra de offerings), isolamento entre empresas, restrições de integridade e rollback.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const U: Record<string, string> = {};
const raiz = process.cwd();
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000016_modalidades_da_empresa.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000016_modalidades_da_empresa.down.sql"), "utf8");
const GRADE_SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000017_grade_de_aulas.sql"), "utf8");
const GRADE_DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000017_grade_de_aulas.down.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `MD ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
const le = async (quem: string, empresa = A.id) => Number((await db.as({ user: U[quem] }, "select count(*)::int as n from company_modalities where client_id = $1", [empresa])).rows[0].n);
const erro = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const nova = (quem: string, nome: string, empresa = A.id) => db.as({ user: U[quem] }, "insert into company_modalities (client_id, name, what_is) values ($1, $2, 'texto') returning id", [empresa, nome]);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "MA");
  B = await company(db, "MB");
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  U["gerente com catalogo"] = await entrar("Gerente", ["catalogo", "clientes", "conversas"]);
  U["sem permissões"] = await entrar("Sem permissões", []);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
  // cada empresa já nasce nos fixtures com uma modalidade do banco ('musculacao', "Musculação", "Treino com pesos.")
}, 90000);
afterAll(async () => db?.close());

describe("leitura", () => {
  it("lê quem acessa a empresa (dono, gerente, recepção, até sem permissões) e a equipe Naya", async () => {
    for (const q of ["dono", "gerente com catalogo", "recepção", "sem permissões", "equipe Naya"]) expect(await le(q), q).toBe(1);
  });
  it("isolamento: ninguém lê as modalidades de outra empresa, e a anon não alcança a tabela", async () => {
    expect(await le("dono de outra empresa", A.id)).toBe(0);
    expect(await le("dono", B.id)).toBe(0);
    expect(await le("dono de outra empresa", B.id)).toBe(1);
    expect(await erro(db.as("anon", "select count(*) from company_modalities"))).toMatch(/permission denied/);
  });
  it("RLS ligada, com uma policy de leitura e uma de escrita, ambas só para authenticated", async () => {
    const r = (await db.query("select policyname, cmd, roles::text as roles from pg_policies where tablename = 'company_modalities' order by policyname")).rows;
    expect(r).toEqual([{ policyname: "alterar", cmd: "ALL", roles: "{authenticated}" }, { policyname: "ver", cmd: "SELECT", roles: "{authenticated}" }]);
    expect((await db.query("select relrowsecurity from pg_class where relname = 'company_modalities'")).rows[0].relrowsecurity).toBe(true);
  });
});

describe("escrita: dono ou gerente com catalogo editam e criam", () => {
  it("dono, gerente com catalogo e equipe Naya criam, editam qualquer campo do texto e apagam", async () => {
    for (const q of ["dono", "gerente com catalogo", "equipe Naya"]) {
      expect((await nova(q, `Aula do ${q}`)).rowCount, `${q}: insert`).toBe(1); // cada db.as desfaz no fim; a linha para editar e apagar é criada à parte
      const id = (await db.query("insert into company_modalities (client_id, name) values ($1, $2) returning id", [A.id, `Base ${q}`])).rows[0].id as string;
      const up = await db.as({ user: U[q] }, "update company_modalities set what_is = 'novo', purpose = 'p', benefits = 'b', care_note = 'c', audience = 'a', name = $2, active = false where id = $1 returning id", [id, `Renomeada ${q}`]);
      expect(up.rowCount, `${q}: update`).toBe(1);
      expect((await db.as({ user: U[q] }, "delete from company_modalities where id = $1", [id])).rowCount, `${q}: delete`).toBe(1);
      await db.query("delete from company_modalities where id = $1", [id]);
    }
  });
  it("recepção e quem não tem a permissão catalogo não gravam, nem editam, nem apagam", async () => {
    for (const q of ["recepção", "sem permissões"]) {
      expect(await erro(nova(q, `Tentativa ${q}`)), `${q}: insert`).toMatch(/row-level security/);
      expect((await db.as({ user: U[q] }, "update company_modalities set what_is = 'x' where client_id = $1", [A.id])).rowCount, `${q}: update`).toBe(0);
      expect((await db.as({ user: U[q] }, "delete from company_modalities where client_id = $1", [A.id])).rowCount, `${q}: delete`).toBe(0);
    }
    expect((await db.query("select what_is from company_modalities where client_id = $1 and bank_key = 'musculacao'", [A.id])).rows[0].what_is).toBe("Treino com pesos.");
  });
  it("o dono de outra empresa não grava nem edita nada aqui", async () => {
    expect(await erro(nova("dono de outra empresa", "Invasão"))).toMatch(/row-level security/);
    expect((await db.as({ user: U["dono de outra empresa"] }, "update company_modalities set name = 'X' where client_id = $1", [A.id])).rowCount).toBe(0);
    expect((await db.as({ user: U["dono de outra empresa"] }, "delete from company_modalities where client_id = $1", [A.id])).rowCount).toBe(0);
  });
});

describe("integridade", () => {
  const tenta = async (sql: string, params: unknown[] = []) => {
    await db.query("begin");
    try { await db.query(sql, params); return ""; } catch (e) { return (e as Error).message; } finally { await db.query("rollback"); }
  };
  it("nome obrigatório de 2 a 80 caracteres; textos de até 600; bank_key bem formada", async () => {
    expect(await tenta("insert into company_modalities (client_id, name) values ($1, 'X')", [A.id])).toMatch(/check/i);
    expect(await tenta("insert into company_modalities (client_id, name) values ($1, $2)", [A.id, "n".repeat(81)])).toMatch(/check/i);
    expect(await tenta("insert into company_modalities (client_id, name) values ($1, '   ')", [A.id])).toMatch(/check/i);
    for (const campo of ["what_is", "purpose", "benefits", "care_note"]) expect(await tenta(`insert into company_modalities (client_id, name, ${campo}) values ($1, 'Aula nova', $2)`, [A.id, "t".repeat(601)]), campo).toMatch(/check/i);
    expect(await tenta("insert into company_modalities (client_id, name, audience) values ($1, 'Aula nova', $2)", [A.id, "t".repeat(201)])).toMatch(/check/i);
    expect(await tenta("insert into company_modalities (client_id, name, bank_key) values ($1, 'Aula nova', 'Chave Ruim')", [A.id])).toMatch(/check/i);
    expect(await tenta("insert into company_modalities (client_id, name, what_is, purpose, benefits, care_note, audience, bank_key) values ($1, 'Aula nova', $2, $2, $2, $2, $3, 'aula_nova')", [A.id, "t".repeat(600), "a".repeat(200)])).toBe("");
  });
  it("um nome por empresa sem diferenciar maiúsculas; a mesma sugestão do banco só uma vez; outra empresa pode repetir", async () => {
    expect(await tenta("insert into company_modalities (client_id, name) values ($1, '  MUSCULAÇÃO ')", [A.id])).toMatch(/company_modalities_nome_idx|duplicate/); // espaços e maiúsculas não contam
    expect(await tenta("insert into company_modalities (client_id, name) values ($1, 'Musculação 2')", [A.id])).toBe("");
    expect(await tenta("insert into company_modalities (client_id, name, bank_key) values ($1, 'Outro nome', 'musculacao')", [A.id])).toMatch(/company_modalities_banco_idx|duplicate/);
    expect(await tenta("insert into company_modalities (client_id, name, bank_key) values ($1, 'Pilates', 'pilates')", [B.id])).toBe("");
  });
  it("modalidade própria (sem bank_key) pode repetir 'sem chave' várias vezes com nomes diferentes", async () => {
    await db.query("begin");
    try {
      await db.query("insert into company_modalities (client_id, name) values ($1, 'Aula própria 1'), ($1, 'Aula própria 2')", [A.id]);
      expect(Number((await db.query("select count(*)::int as n from company_modalities where client_id = $1 and bank_key is null", [A.id])).rows[0].n)).toBe(2);
    } finally { await db.query("rollback"); }
  });
  it("apagar a empresa leva as modalidades junto (cascata)", async () => {
    const C = await company(db, "MC");
    await db.query("begin");
    try {
      await db.query("insert into company_modalities (client_id, name) values ($1, 'Aula')", [C.id]);
      await db.query("delete from clients where id = $1", [C.id]);
      expect(Number((await db.query("select count(*)::int as n from company_modalities where client_id = $1", [C.id])).rows[0].n)).toBe(0);
    } finally { await db.query("rollback"); }
  });
});

describe("rollback", () => {
  it("a descida remove a tabela e subir de novo restaura as duas policies", async () => {
    await db.query("begin");
    try {
      await roda(GRADE_DESCIDA); // a grade de aulas aponta para as modalidades: desfaz-se primeiro (ordem inversa das migrations)
      await roda(DESCIDA);
      expect((await db.query("select to_regclass('public.company_modalities') as t")).rows[0].t).toBeNull();
      await roda(SUBIDA);
      expect((await db.query("select to_regclass('public.company_modalities') as t")).rows[0].t).not.toBeNull();
      expect(Number((await db.query("select count(*)::int as n from pg_policies where tablename = 'company_modalities'")).rows[0].n)).toBe(2);
    } finally { await db.query("rollback"); }
  });
});
