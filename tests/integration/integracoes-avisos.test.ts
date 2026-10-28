// Gatilho por webhook, fatia 1 (migração 20261214000018): integrações e avisos. Leitura por quem tem a permissão configuracoes e pela equipe Naya, isolamento entre empresas,
// escrita SÓ pelo servidor (ninguém grava aviso falso nem muda chave pela API), integridade, ligação só com dados da mesma empresa e rollback.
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
const U: Record<string, string> = {};
const raiz = process.cwd();
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000018_integracoes_avisos.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000018_integracoes_avisos.down.sql"), "utf8");
// A parte 2a da cobrança (20261214000019) depende destas tabelas: desce antes e sobe depois, na ordem das migrations.
const DESCIDA_2A = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000019_cobranca_lista.down.sql"), "utf8");
const SUBIDA_2A = readFileSync(join(raiz, "supabase", "migrations", "20261214000019_cobranca_lista.sql"), "utf8");
const DESCIDA_EVO = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000020_conector_evo.down.sql"), "utf8");
const SUBIDA_EVO = readFileSync(join(raiz, "supabase", "migrations", "20261214000020_conector_evo.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const DESCIDA_EVO_RADAR = readFileSync(join(process.cwd(), "supabase", "rollbacks", "20261214000024_evo_condicoes_radar.down.sql"), "utf8"); // as portarias do Radar dependem destas tabelas: descem antes

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `IN ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
const n = async (quem: string, tabela: string, empresa = A.id) => Number((await db.as({ user: U[quem] }, `select count(*)::int as n from ${tabela} where client_id = $1`, [empresa])).rows[0].n);
const erro = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
async function comoServidor<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try { await db.query("set local role service_role"); return await fn(); } finally { await db.query("rollback"); }
}

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "IA");
  B = await company(db, "IB");
  EP_A = (await db.query("select id from integration_endpoints where client_id = $1 limit 1", [A.id])).rows[0].id as string;
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  U["gerente com configuracoes"] = await entrar("Gerente", ["configuracoes", "conversas"]);
  U["sem permissões"] = await entrar("Sem permissões", []);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 90000);
afterAll(async () => db?.close());

describe("leitura", () => {
  it("lê o dono, quem tem configuracoes e a equipe Naya, nas duas tabelas; recepção e sem permissões não leem", async () => {
    for (const t of ["integration_endpoints", "integration_events"]) {
      for (const q of ["dono", "gerente com configuracoes", "equipe Naya"]) expect(await n(q, t), `${q}: ${t}`).toBe(1);
      for (const q of ["recepção", "sem permissões"]) expect(await n(q, t), `${q}: ${t}`).toBe(0);
    }
  });
  it("isolamento entre empresas e anon sem acesso", async () => {
    for (const t of ["integration_endpoints", "integration_events"]) {
      expect(await n("dono de outra empresa", t, A.id), t).toBe(0);
      expect(await n("dono", t, B.id), t).toBe(0);
      expect(await erro(db.as("anon", `select count(*) from ${t}`)), t).toMatch(/permission denied/);
    }
  });
  it("só existe a policy de leitura: nenhuma de INSERT, UPDATE ou DELETE, e a RLS está ligada nas duas", async () => {
    for (const t of ["integration_endpoints", "integration_events"]) {
      expect((await db.query("select policyname, cmd from pg_policies where tablename = $1", [t])).rows, t).toEqual([{ policyname: "ver", cmd: "SELECT" }]);
      expect((await db.query("select relrowsecurity from pg_class where relname = $1", [t])).rows[0].relrowsecurity, t).toBe(true);
    }
  });
});

describe("escrita só pelo servidor", () => {
  it("nenhum usuário grava pela API, nem o dono, nem quem tem configuracoes, nem a equipe Naya", async () => {
    for (const q of ["dono", "gerente com configuracoes", "equipe Naya", "recepção"]) {
      expect(await erro(db.as({ user: U[q] }, "insert into integration_endpoints (client_id, name) values ($1, 'Falsa')", [A.id])), `${q}: endpoint`).toMatch(/row-level security|permission denied/);
      expect(await erro(db.as({ user: U[q] }, "insert into integration_events (client_id, endpoint_id, external_id, event_type, payload) values ($1, $2, 'falso', 'cobranca.falhou', '{}')", [A.id, EP_A])), `${q}: aviso`).toMatch(/row-level security|permission denied/);
      for (const t of ["integration_endpoints", "integration_events"]) {
        expect((await db.as({ user: U[q] }, `update ${t} set client_id = client_id where client_id = $1`, [A.id])).rowCount, `${q}: update ${t}`).toBe(0);
        expect((await db.as({ user: U[q] }, `delete from ${t} where client_id = $1`, [A.id])).rowCount, `${q}: delete ${t}`).toBe(0);
      }
    }
  });
  it("o servidor (service_role) grava, atualiza e apaga", async () => {
    await comoServidor(async () => {
      await db.query("insert into integration_events (client_id, endpoint_id, external_id, event_type, payload) values ($1, $2, 'novo', 'cobranca.falhou', '{\"dados\":{}}')", [A.id, EP_A]);
      expect((await db.query("update integration_endpoints set status = 'pausada', last_event_at = now() where id = $1", [EP_A])).rowCount).toBe(1);
      expect((await db.query("delete from integration_events where client_id = $1", [A.id])).rowCount).toBe(2);
    });
  });
});

describe("integridade", () => {
  const tenta = async (sql: string, params: unknown[] = []) => {
    await db.query("begin");
    try { await db.query("set local role service_role"); await db.query(sql, params); return ""; } catch (e) { return (e as Error).message; } finally { await db.query("rollback"); }
  };
  const ev = "insert into integration_events (client_id, endpoint_id, external_id, event_type, payload";
  it("integração: nome de 2 a 80, situação ativa ou pausada, limite de 1 a 600 por minuto, até 20 domínios", async () => {
    const e = "insert into integration_endpoints (client_id, name";
    expect(await tenta(`${e}) values ($1, 'X')`, [A.id])).toMatch(/check/i);
    expect(await tenta(`${e}) values ($1, $2)`, [A.id, "n".repeat(81)])).toMatch(/check/i);
    expect(await tenta(`${e}, status) values ($1, 'Sistema', 'qualquer')`, [A.id])).toMatch(/check/i);
    expect(await tenta(`${e}, per_minute) values ($1, 'Sistema', 0)`, [A.id])).toMatch(/check/i);
    expect(await tenta(`${e}, per_minute) values ($1, 'Sistema', 601)`, [A.id])).toMatch(/check/i);
    expect(await tenta(`${e}, link_domains) values ($1, 'Sistema', $2)`, [A.id, Array.from({ length: 21 }, (_, i) => `d${i}.com`)])).toMatch(/check/i);
    expect(await tenta(`${e}, per_minute) values ($1, 'Sistema', 600)`, [A.id])).toBe("");
  });
  it("aviso: tipo conhecido, situação conhecida, id de 1 a 100, final do telefone com 4 dígitos, conteúdo objeto de até 16 mil caracteres", async () => {
    expect(await tenta(`${ev}) values ($1, $2, 'x', 'tipo.estranho', '{}')`, [A.id, EP_A])).toMatch(/check/i);
    expect(await tenta(`${ev}, status) values ($1, $2, 'x', 'cobranca.falhou', '{}', 'enviado')`, [A.id, EP_A])).toMatch(/check/i);
    expect(await tenta(`${ev}) values ($1, $2, '', 'cobranca.falhou', '{}')`, [A.id, EP_A])).toMatch(/check/i);
    expect(await tenta(`${ev}) values ($1, $2, $3, 'cobranca.falhou', '{}')`, [A.id, EP_A, "i".repeat(101)])).toMatch(/check/i);
    expect(await tenta(`${ev}, contact_phone_tail) values ($1, $2, 'x', 'cobranca.falhou', '{}', '12345')`, [A.id, EP_A])).toMatch(/check/i);
    expect(await tenta(`${ev}, contact_phone_tail) values ($1, $2, 'x', 'cobranca.falhou', '{}', '5527999991234')`, [A.id, EP_A])).toMatch(/check/i); // o telefone inteiro não cabe
    expect(await tenta(`${ev}) values ($1, $2, 'x', 'cobranca.falhou', '[]')`, [A.id, EP_A])).toMatch(/check/i);
    expect(await tenta(`${ev}) values ($1, $2, 'x', 'cobranca.falhou', $3)`, [A.id, EP_A, JSON.stringify({ t: "x".repeat(16001) })])).toMatch(/check/i);
    expect(await tenta(`${ev}, contact_phone_tail) values ($1, $2, 'x', 'checkout.abandonado', '{}', '1234')`, [A.id, EP_A])).toBe("");
  });
  it("o mesmo aviso (integração e identificador) só uma vez; outro identificador ou outra integração convive", async () => {
    await db.query("begin");
    try {
      await db.query("set local role service_role");
      await db.query(`${ev}) values ($1, $2, 'u1', 'cobranca.falhou', '{}')`, [A.id, EP_A]);
      await db.query("savepoint s");
      expect(await erro(db.query(`${ev}) values ($1, $2, 'u1', 'cobranca.falhou', '{}')`, [A.id, EP_A]))).toMatch(/integration_events_unico_idx|duplicate/);
      await db.query("rollback to savepoint s");
      await db.query(`${ev}) values ($1, $2, 'u2', 'cobranca.falhou', '{}')`, [A.id, EP_A]);
    } finally { await db.query("rollback"); }
  });
  it("o aviso só aponta para integração e contato da MESMA empresa (a ligação confere o client_id)", async () => {
    const epB = (await db.query("select id from integration_endpoints where client_id = $1 limit 1", [B.id])).rows[0].id as string;
    const contatoB = (await db.query("select id from contacts where client_id = $1 limit 1", [B.id])).rows[0].id as string;
    expect(await tenta(`${ev}) values ($1, $2, 'x', 'cobranca.falhou', '{}')`, [A.id, epB])).toMatch(/foreign key|_tenant/);
    expect(await tenta(`${ev}, contact_id) values ($1, $2, 'x', 'cobranca.falhou', '{}', $3)`, [A.id, EP_A, contatoB])).toMatch(/foreign key|_tenant/);
  });
  it("apagar o contato mantém o aviso (fica sem o contato), para não travar a exclusão de dados do contato (LGPD)", async () => {
    await db.query("begin");
    try {
      const contato = (await db.query("insert into contacts (client_id, name, phone) values ($1, 'Contato do aviso', '5511900000001') returning id", [A.id])).rows[0].id as string;
      await db.query("insert into integration_events (client_id, endpoint_id, external_id, event_type, payload, contact_id) values ($1, $2, 'com-contato', 'cobranca.falhou', '{}', $3)", [A.id, EP_A, contato]);
      await db.query("delete from contacts where id = $1", [contato]);
      const r = (await db.query("select contact_id from integration_events where endpoint_id = $1 and external_id = 'com-contato'", [EP_A])).rows;
      expect(r).toEqual([{ contact_id: null }]);
    } finally { await db.query("rollback"); }
  });
  it("apagar a integração leva os avisos; apagar a empresa leva tudo (cascata)", async () => {
    const C = await company(db, "IC");
    await db.query("begin");
    try {
      const ep = (await db.query("select id from integration_endpoints where client_id = $1", [C.id])).rows[0].id as string;
      expect(Number((await db.query("select count(*)::int as n from integration_events where endpoint_id = $1", [ep])).rows[0].n)).toBe(1);
      await db.query("delete from integration_endpoints where id = $1", [ep]);
      expect(Number((await db.query("select count(*)::int as n from integration_events where client_id = $1", [C.id])).rows[0].n)).toBe(0);
      await db.query("delete from clients where id = $1", [C.id]);
      expect(Number((await db.query("select count(*)::int as n from integration_endpoints where client_id = $1", [C.id])).rows[0].n)).toBe(0);
    } finally { await db.query("rollback"); }
  });
});

describe("rollback", () => {
  it("a descida remove as duas tabelas e as chaves de integração em secrets; subir de novo restaura as duas policies", async () => {
    await db.query("begin");
    try {
      await db.query("insert into secrets (client_id, owner_kind, owner_id, name, value_enc) values ($1, 'integration', $2, 'signing_key', 'v2.x.y.z.w')", [A.id, EP_A]);
      await roda(DESCIDA_EVO_RADAR);
      await roda(DESCIDA_EVO); // o conector EVO aponta para as integrações: desce antes
      await roda(DESCIDA_2A);
      await roda(DESCIDA);
      expect((await db.query("select to_regclass('public.integration_events') as a, to_regclass('public.integration_endpoints') as b")).rows[0]).toEqual({ a: null, b: null });
      expect(Number((await db.query("select count(*)::int as n from secrets where owner_kind = 'integration'")).rows[0].n)).toBe(0);
      await roda(SUBIDA);
      await roda(SUBIDA_2A);
      await roda(SUBIDA_EVO);
      expect(Number((await db.query("select count(*)::int as n from pg_policies where tablename in ('integration_endpoints', 'integration_events')")).rows[0].n)).toBe(2);
    } finally { await db.query("rollback"); }
  });
});
