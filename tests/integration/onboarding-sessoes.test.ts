// Onboarding Inteligente, F1, fatia 2 (migração 20261214000015): a tabela de sessões. Leitura por permissão cerebro e equipe Naya, isolamento entre empresas,
// escrita SÓ pelo servidor (ninguém se auto-autoriza pela API), restrições de integridade e rollback.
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
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000015_onboarding_sessoes.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000015_onboarding_sessoes.down.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `OB ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
const le = async (quem: string, empresa = A.id) => Number((await db.as({ user: U[quem] }, "select count(*)::int as n from onboarding_sessions where client_id = $1", [empresa])).rows[0].n);
const erro = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
// Como o servidor (service_role), em transação desfeita.
async function comoServidor<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try { await db.query("set local role service_role"); return await fn(); } finally { await db.query("rollback"); }
}

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "OA");
  B = await company(db, "OB");
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  U["gerente com cerebro"] = await entrar("Gerente", ["cerebro", "clientes", "conversas"]);
  U["sem permissões"] = await entrar("Sem permissões", []);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 90000);
afterAll(async () => db?.close());

describe("leitura", () => {
  it("lê o dono, quem tem a permissão cerebro e a equipe Naya; não lê recepção sem cerebro nem quem não tem permissão", async () => {
    for (const q of ["dono", "gerente com cerebro", "equipe Naya"]) expect(await le(q), q).toBe(1);
    for (const q of ["recepção", "sem permissões"]) expect(await le(q), q).toBe(0);
  });
  it("isolamento: ninguém lê as sessões de outra empresa, e a anon não alcança a tabela", async () => {
    expect(await le("dono de outra empresa", A.id)).toBe(0);
    expect(await le("dono", B.id)).toBe(0);
    expect(await le("dono de outra empresa", B.id)).toBe(1);
    expect(await erro(db.as("anon", "select count(*) from onboarding_sessions"))).toMatch(/permission denied/);
  });
  it("só existe a policy de leitura: nenhuma de INSERT, UPDATE ou DELETE, e a RLS está ligada", async () => {
    const r = (await db.query("select policyname, cmd, permissive from pg_policies where tablename = 'onboarding_sessions'")).rows;
    expect(r).toEqual([{ policyname: "ver", cmd: "SELECT", permissive: "PERMISSIVE" }]);
    expect((await db.query("select relrowsecurity from pg_class where relname = 'onboarding_sessions'")).rows[0].relrowsecurity).toBe(true);
  });
});

describe("escrita só pelo servidor", () => {
  it("nenhum usuário grava direto pela API, nem o dono, nem quem tem cerebro, nem a equipe Naya", async () => {
    for (const q of ["dono", "gerente com cerebro", "equipe Naya", "recepção"]) {
      expect(await erro(db.as({ user: U[q] }, "insert into onboarding_sessions (client_id, template_key) values ($1, 'outro')", [A.id])), `${q}: insert`).toMatch(/row-level security|permission denied/);
      expect((await db.as({ user: U[q] }, "update onboarding_sessions set status = 'descartado' where client_id = $1", [A.id])).rowCount, `${q}: update`).toBe(0);
      expect((await db.as({ user: U[q] }, "delete from onboarding_sessions where client_id = $1", [A.id])).rowCount, `${q}: delete`).toBe(0);
    }
  });
  it("quem tem cerebro não consegue se auto-autorizar mexendo no campo authorizations", async () => {
    const r = await db.as({ user: U["gerente com cerebro"] }, "update onboarding_sessions set authorizations = '[{\"user\":\"eu\",\"escopo\":[\"aplicar\"]}]' where client_id = $1 returning id", [A.id]);
    expect(r.rowCount).toBe(0);
    expect((await db.query("select authorizations from onboarding_sessions where client_id = $1", [A.id])).rows[0].authorizations).toEqual([]);
  });
  it("o servidor (service_role) grava, atualiza e apaga", async () => {
    await comoServidor(async () => {
      await db.query("update onboarding_sessions set status = 'respondido', answers = '{\"sobre\":{\"texto\":\"x\"}}' where client_id = $1", [A.id]);
      expect((await db.query("select status from onboarding_sessions where client_id = $1", [A.id])).rows[0].status).toBe("respondido");
      expect((await db.query("delete from onboarding_sessions where client_id = $1", [A.id])).rowCount).toBe(1);
    });
  });
});

describe("integridade", () => {
  // Dentro da transação do servidor, um erro esperado aborta tudo; o savepoint isola cada tentativa.
  const tenta = async (sql: string, params: unknown[] = []) => {
    await db.query("savepoint tentativa");
    try { await db.query(sql, params); await db.query("release savepoint tentativa"); return ""; }
    catch (e) { await db.query("rollback to savepoint tentativa"); return (e as Error).message; }
  };
  const limpa = () => db.query("delete from onboarding_sessions where client_id = $1", [A.id]);
  it("aceita uma sessão mínima", async () => {
    await comoServidor(async () => {
      await limpa();
      expect(await tenta("insert into onboarding_sessions (client_id, template_key) values ($1, 'academia')", [A.id])).toBe("");
    });
  });
  it("recusa status inválido, modelo mal formado, custo negativo e JSON do tipo errado", async () => {
    await comoServidor(async () => {
      await limpa();
      for (const [campos, valores] of [
        ["status", "'qualquer'"], ["template_key", "'Academia X'"], ["cost_micros", "-1"], ["answers", "'[]'"], ["authorizations", "'{}'"], ["proposal", "'[]'"], ["applied", "'[]'"],
      ] as const) {
        const sql = campos === "template_key"
          ? `insert into onboarding_sessions (client_id, template_key) values ($1, ${valores})`
          : `insert into onboarding_sessions (client_id, template_key, ${campos}) values ($1, 'outro', ${valores})`;
        expect(await tenta(sql, [A.id]), campos).toMatch(/check/i);
      }
    });
  });
  it("proposto exige proposta; aplicado exige o registro do que foi aplicado e quando", async () => {
    await comoServidor(async () => {
      await limpa();
      expect(await tenta("insert into onboarding_sessions (client_id, template_key, status) values ($1, 'academia', 'proposto')", [A.id])).toMatch(/onboarding_proposta_existe/);
      expect(await tenta("insert into onboarding_sessions (client_id, template_key, status, proposal) values ($1, 'academia', 'aplicado', '{}')", [A.id])).toMatch(/onboarding_aplicado_registrado/);
      expect(await tenta("insert into onboarding_sessions (client_id, template_key, status, proposal, applied, applied_at) values ($1, 'academia', 'aplicado', '{}', '{}', now())", [A.id])).toBe("");
    });
  });
  it("registrar a leitura do aviso exige a versão do aviso", async () => {
    await comoServidor(async () => {
      await limpa();
      expect(await tenta("insert into onboarding_sessions (client_id, template_key, privacy_notice_ack_at) values ($1, 'academia', now())", [A.id])).toMatch(/onboarding_aviso_com_versao/);
      expect(await tenta("insert into onboarding_sessions (client_id, template_key, privacy_notice_version, privacy_notice_ack_at, privacy_notice_ack_by) values ($1, 'academia', 'v1', now(), $2)", [A.id, A.owner])).toBe("");
    });
  });
  it("uma sessão em andamento por empresa e modelo; encerrada não impede outra; outro modelo convive", async () => {
    await comoServidor(async () => {
      await limpa();
      expect(await tenta("insert into onboarding_sessions (client_id, template_key) values ($1, 'academia')", [A.id])).toBe("");
      expect(await tenta("insert into onboarding_sessions (client_id, template_key) values ($1, 'academia')", [A.id])).toMatch(/onboarding_sessions_aberta_idx|duplicate/);
      expect(await tenta("insert into onboarding_sessions (client_id, template_key) values ($1, 'clinica')", [A.id])).toBe("");
      await db.query("update onboarding_sessions set status = 'descartado' where client_id = $1 and template_key = 'academia'", [A.id]);
      expect(await tenta("insert into onboarding_sessions (client_id, template_key) values ($1, 'academia')", [A.id])).toBe("");
    });
  });
  it("apagar a empresa leva as sessões junto (cascata)", async () => {
    const C = await company(db, "OC");
    await db.query("begin");
    try {
      expect(Number((await db.query("select count(*)::int as n from onboarding_sessions where client_id = $1", [C.id])).rows[0].n)).toBe(1);
      await db.query("delete from clients where id = $1", [C.id]);
      expect(Number((await db.query("select count(*)::int as n from onboarding_sessions where client_id = $1", [C.id])).rows[0].n)).toBe(0);
    } finally { await db.query("rollback"); }
  });
});

describe("rollback", () => {
  it("a descida remove a tabela e subir de novo restaura tudo", async () => {
    await db.query("begin");
    try {
      await roda(DESCIDA);
      expect((await db.query("select to_regclass('public.onboarding_sessions') as t")).rows[0].t).toBeNull();
      await roda(SUBIDA);
      expect((await db.query("select to_regclass('public.onboarding_sessions') as t")).rows[0].t).not.toBeNull();
      expect(Number((await db.query("select count(*)::int as n from pg_policies where tablename = 'onboarding_sessions'")).rows[0].n)).toBe(1);
    } finally { await db.query("rollback"); }
  });
});
