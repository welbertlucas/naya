// Conector EVO, parte E-b (migração 20261214000020): tipo da integração, conector e espelho mínimo dos alunos. Leitura por quem tem configuracoes e pela equipe Naya,
// isolamento entre empresas, escrita SÓ pelo servidor, integridade, ligação só com dados da mesma empresa, cascatas e rollback.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let EP_A = "";
let CONN_A = "";
let CONTATO_A = "";
const U: Record<string, string> = {};
const TABELAS = ["evo_connectors", "evo_members"];
const raiz = process.cwd();
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000020_conector_evo.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000020_conector_evo.down.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const DESCIDA_EVO_RADAR = readFileSync(join(process.cwd(), "supabase", "rollbacks", "20261214000024_evo_condicoes_radar.down.sql"), "utf8"); // as portarias do Radar dependem destas tabelas: descem antes

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `EVO ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
const n = async (quem: string, tabela: string, empresa = A.id) => Number((await db.as({ user: U[quem] }, `select count(*)::int as n from ${tabela} where client_id = $1`, [empresa])).rows[0].n);
const erro = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
async function comoServidor(sql: string, params: unknown[] = []): Promise<string> {
  await db.query("begin");
  try { await db.query("set local role service_role"); await db.query(sql, params); return ""; } catch (e) { return (e as Error).message; } finally { await db.query("rollback"); }
}

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "EA");
  B = await company(db, "EB");
  EP_A = (await db.query("select id from integration_endpoints where client_id = $1 limit 1", [A.id])).rows[0].id as string;
  CONN_A = (await db.query("select id from evo_connectors where client_id = $1", [A.id])).rows[0].id as string;
  CONTATO_A = (await db.query("insert into contacts (client_id, name, phone) values ($1, 'Aluno EVO', '5561992120001') returning id", [A.id])).rows[0].id as string;
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  U["gerente com configuracoes"] = await entrar("Gerente", ["configuracoes"]);
  U["marketing só com campanhas"] = await entrar("Marketing", ["campanhas"]);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 90000);
afterAll(async () => db?.close());

describe("leitura", () => {
  it("lê o dono, quem tem configuracoes e a equipe Naya; recepção e quem só tem campanhas não leem", async () => {
    for (const t of TABELAS) {
      for (const q of ["dono", "gerente com configuracoes", "equipe Naya"]) expect(await n(q, t), `${q}: ${t}`).toBe(1);
      for (const q of ["recepção", "marketing só com campanhas"]) expect(await n(q, t), `${q}: ${t}`).toBe(0);
    }
  });
  it("isolamento entre empresas e anon sem acesso", async () => {
    for (const t of TABELAS) {
      expect(await n("dono de outra empresa", t, A.id), t).toBe(0);
      expect(await n("dono", t, B.id), t).toBe(0);
      expect(await erro(db.as("anon", `select count(*) from ${t}`)), t).toMatch(/permission denied/);
    }
  });
  it("só existe a policy de leitura e a RLS está ligada nas duas", async () => {
    for (const t of TABELAS) {
      expect((await db.query("select policyname, cmd from pg_policies where tablename = $1", [t])).rows, t).toEqual([{ policyname: "ver", cmd: "SELECT" }]);
      expect((await db.query("select relrowsecurity from pg_class where relname = $1", [t])).rows[0].relrowsecurity, t).toBe(true);
    }
  });
});

describe("escrita só pelo servidor", () => {
  it("nenhum usuário grava, muda ou apaga pela API, nem o dono, nem a equipe Naya", async () => {
    for (const q of ["dono", "gerente com configuracoes", "equipe Naya"]) {
      expect(await erro(db.as({ user: U[q] }, "insert into evo_connectors (client_id, endpoint_id, start_date) values ($1, $2, '2026-11-01')", [A.id, EP_A])), `${q}: conector`).toMatch(/row-level security|permission denied|duplicate/);
      expect(await erro(db.as({ user: U[q] }, "insert into evo_members (client_id, connector_id, member_id) values ($1, $2, 999)", [A.id, CONN_A])), `${q}: espelho`).toMatch(/row-level security|permission denied/);
      for (const t of TABELAS) {
        expect((await db.as({ user: U[q] }, `update ${t} set client_id = client_id where client_id = $1`, [A.id])).rowCount, `${q}: update ${t}`).toBe(0);
        expect((await db.as({ user: U[q] }, `delete from ${t} where client_id = $1`, [A.id])).rowCount, `${q}: delete ${t}`).toBe(0);
      }
      expect((await db.as({ user: U[q] }, "update integration_endpoints set kind = 'evo' where client_id = $1", [A.id])).rowCount, `${q}: kind`).toBe(0);
    }
  });
  it("o servidor grava, atualiza e apaga", async () => {
    expect(await comoServidor("update evo_connectors set status = 'desligado', off_reason = 'teste' where id = $1", [CONN_A])).toBe("");
    expect(await comoServidor("insert into evo_members (client_id, connector_id, member_id, birth_md) values ($1, $2, 202, '12-31')", [A.id, CONN_A])).toBe("");
    expect(await comoServidor("delete from evo_members where connector_id = $1", [CONN_A])).toBe("");
  });
});

describe("integridade", () => {
  it("tipo da integração: webhook (padrão) ou evo", async () => {
    expect((await db.query("select kind from integration_endpoints where id = $1", [EP_A])).rows[0].kind).toBe("webhook");
    expect(await comoServidor("update integration_endpoints set kind = 'outro' where id = $1", [EP_A])).toMatch(/check/);
    expect(await comoServidor("update integration_endpoints set kind = 'evo' where id = $1", [EP_A])).toBe("");
  });
  it("conector: um por integração, situação conhecida, hora de 0 a 23, link de reserva https, contadores não negativos, mês AAAA-MM", async () => {
    expect(await comoServidor("insert into evo_connectors (client_id, endpoint_id, start_date) values ($1, $2, '2026-11-01')", [A.id, EP_A])).toMatch(/duplicate|unique/);
    for (const [col, v] of [["status", "pausado"], ["run_hour", "24"], ["fallback_link", "http://inseguro.com"], ["fallback_link", "https://com espaço"], ["req_day", "-1"], ["req_month", "2026/11"], ["attempts", "-1"], ["mirror_skip", "-5"]]) {
      expect(await comoServidor(`update evo_connectors set ${col} = $2 where id = $1`, [CONN_A, v]), `${col}=${v}`).toMatch(/check|invalid input/);
    }
    expect(await comoServidor("update evo_connectors set fallback_link = 'https://academia.com.br/pagar', run_hour = 0, req_month = '2026-11' where id = $1", [CONN_A])).toBe("");
  });
  it("espelho: aluno positivo, um por conector, mês-dia válido e sem o ano, textos curtos", async () => {
    expect(await comoServidor("insert into evo_members (client_id, connector_id, member_id) values ($1, $2, 101)", [A.id, CONN_A])).toMatch(/duplicate|unique/);
    for (const [col, v] of [["birth_md", "1990-04-12"], ["birth_md", "13-01"], ["birth_md", "02-32"], ["membership_name", "x".repeat(121)], ["membership_status", "x".repeat(41)]]) {
      expect(await comoServidor(`update evo_members set ${col} = $2 where connector_id = $1`, [CONN_A, v]), `${col}=${v}`).toMatch(/check/);
    }
    expect(await comoServidor("insert into evo_members (client_id, connector_id, member_id) values ($1, $2, 0)", [A.id, CONN_A])).toMatch(/check/);
  });
  it("conector e espelho só apontam para integração, conector e contato da MESMA empresa", async () => {
    const epB = (await db.query("select id from integration_endpoints where client_id = $1 limit 1", [B.id])).rows[0].id;
    const contatoB = (await db.query("select id from contacts where client_id = $1 limit 1", [B.id])).rows[0].id;
    const connB = (await db.query("select id from evo_connectors where client_id = $1", [B.id])).rows[0].id;
    expect(await comoServidor("insert into evo_connectors (client_id, endpoint_id, start_date) values ($1, $2, '2026-11-01')", [A.id, epB])).toMatch(/foreign key|violates/);
    expect(await comoServidor("insert into evo_members (client_id, connector_id, member_id) values ($1, $2, 303)", [A.id, connB])).toMatch(/foreign key|violates/);
    expect(await comoServidor("insert into evo_members (client_id, connector_id, member_id, contact_id) values ($1, $2, 303, $3)", [A.id, CONN_A, contatoB])).toMatch(/foreign key|violates/);
  });
  it("apagar o contato leva a linha dele no espelho (LGPD); apagar a integração leva o conector e o espelho", async () => {
    await db.query("begin");
    try {
      await db.query("insert into evo_members (client_id, connector_id, member_id, contact_id) values ($1, $2, 404, $3)", [A.id, CONN_A, CONTATO_A]);
      await db.query("delete from contacts where id = $1", [CONTATO_A]);
      expect(Number((await db.query("select count(*)::int as n from evo_members where member_id = 404")).rows[0].n)).toBe(0);
      await db.query("delete from integration_endpoints where id = $1", [EP_A]);
      expect(Number((await db.query("select count(*)::int as n from evo_connectors where id = $1", [CONN_A])).rows[0].n)).toBe(0);
      expect(Number((await db.query("select count(*)::int as n from evo_members where connector_id = $1", [CONN_A])).rows[0].n)).toBe(0);
    } finally { await db.query("rollback"); }
  });
});

describe("rollback", () => {
  it("a descida remove as duas tabelas, as integrações evo com o DNS e o token, e a coluna kind; subir de novo restaura as policies", async () => {
    await db.query("begin");
    try {
      const ep = (await db.query("insert into integration_endpoints (client_id, name, kind) values ($1, 'EVO (W12)', 'evo') returning id", [A.id])).rows[0].id;
      await db.query("insert into secrets (client_id, owner_kind, owner_id, name, value_enc) values ($1, 'integration', $2, 'evo_token', 'v2.x.y.z.w'), ($1, 'integration', $3, 'signing_key', 'v2.x.y.z.w')", [A.id, ep, EP_A]);
      await roda(DESCIDA_EVO_RADAR);
      await roda(DESCIDA);
      expect((await db.query("select to_regclass('public.evo_connectors') as a, to_regclass('public.evo_members') as b")).rows[0]).toEqual({ a: null, b: null });
      expect((await db.query("select count(*)::int as n from information_schema.columns where table_name = 'integration_endpoints' and column_name = 'kind'")).rows[0].n).toBe(0);
      expect(Number((await db.query("select count(*)::int as n from integration_endpoints where id = $1", [ep])).rows[0].n)).toBe(0);
      expect((await db.query("select name from secrets where owner_kind = 'integration' and client_id = $1 order by name", [A.id])).rows).toEqual([{ name: "signing_key" }]);
      await roda(SUBIDA);
      expect(Number((await db.query("select count(*)::int as n from pg_policies where tablename in ('evo_connectors', 'evo_members')")).rows[0].n)).toBe(2);
    } finally { await db.query("rollback"); }
  });
});
