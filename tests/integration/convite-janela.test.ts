// Janela de 30 dias entre convites de pesquisa garantida no banco (gatilho invite_window_guard em nps_invites e
// survey_invites). Concorrência REAL só no Supabase completo (TEST_DATABASE_URL): o PGlite tem uma única conexão,
// então ali os mesmos casos rodam em sequência e o teste de corrida é pulado, nunca simulado.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let onlyChat: string; // usuário com 'conversas' e SEM 'nps' em A

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "JA");
  B = await company(db, "JB");
  onlyChat = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, 'so-conversas@teste.naya')", [onlyChat]);
  const role = String((await db.query("insert into roles (client_id, name, perms) values ($1, 'SoConversas', '{conversas}') returning id", [A.id])).rows[0].id);
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'So Conversas')", [A.id, onlyChat, role]);
}, 60000);
afterAll(async () => db?.close());

const contact = async (c: Company, name = "Contato") => String((await db.query("insert into contacts (client_id, name) values ($1, $2) returning id", [c.id, name])).rows[0].id);
const survey = async (c: Company) => String((await db.query("insert into surveys (client_id, name, status) values ($1, 'P', 'ativa') returning id", [c.id])).rows[0].id);
const nps = (c: Company, contactId: string, at = "now()") => db.query(`insert into nps_invites (client_id, contact_id, created_at) values ($1, $2, ${at}) returning id`, [c.id, contactId]);
const sv = (c: Company, surveyId: string, contactId: string, at = "now()") => db.query(`insert into survey_invites (client_id, survey_id, contact_id, created_at) values ($1, $2, $3, ${at}) returning id`, [c.id, surveyId, contactId]);
const count = async (c: Company, contactId: string) =>
  Number((await db.query("select (select count(*) from nps_invites where client_id = $1 and contact_id = $2) + (select count(*) from survey_invites where client_id = $1 and contact_id = $2) as n", [c.id, contactId])).rows[0].n);

describe("gatilho invite_window_guard (sequencial)", () => {
  it("primeiro convite entra; o segundo do mesmo contato é descartado sem erro, nas duas tabelas", async () => {
    const c = await contact(A); const s = await survey(A);
    expect((await nps(A, c)).rowCount).toBe(1);
    expect((await nps(A, c)).rows).toHaveLength(0);
    expect((await sv(A, s, c)).rows).toHaveLength(0);
    expect(await count(A, c)).toBe(1);
  });
  it("NPS e pesquisa personalizada se bloqueiam nos dois sentidos", async () => {
    const c = await contact(A); const s = await survey(A);
    expect((await sv(A, s, c)).rows).toHaveLength(1);
    expect((await nps(A, c)).rows).toHaveLength(0);
    const c2 = await contact(A);
    expect((await nps(A, c2)).rows).toHaveLength(1);
    expect((await sv(A, s, c2)).rows).toHaveLength(0);
  });
  it("contatos diferentes: ambos entram", async () => {
    const c1 = await contact(A); const c2 = await contact(A);
    expect((await nps(A, c1)).rows).toHaveLength(1);
    expect((await nps(A, c2)).rows).toHaveLength(1);
  });
  it("search_path fixo e sem sombreamento: pg_catalog primeiro, pg_temp por último", async () => {
    const r = await db.query("select proconfig, prosecdef from pg_proc where proname = 'invite_window_guard' and pronamespace = 'public'::regnamespace");
    expect(r.rows[0].prosecdef).toBe(true);
    expect(r.rows[0].proconfig).toEqual(["search_path=pg_catalog, public, pg_temp"]);
  });
  it("convite anterior fora da janela (31 dias): novo convite permitido; dentro (29 dias): bloqueado", async () => {
    const c = await contact(A); const s = await survey(A);
    await nps(A, c, "now() - interval '31 days'");
    expect((await sv(A, s, c)).rows).toHaveLength(1);
    const d = await contact(A);
    await nps(A, d, "now() - interval '29 days'");
    expect((await sv(A, s, d)).rows).toHaveLength(0);
  });
  it("insert histórico (seed, mais de 1 dia atrás) passa intacto, mesmo havendo convite recente", async () => {
    const c = await contact(A); const s = await survey(A);
    await nps(A, c);
    expect((await sv(A, s, c, "now() - interval '200 days'")).rows).toHaveLength(1);
    expect((await sv(A, s, c, "now() - interval '100 days'")).rows).toHaveLength(1);
  });
  it("convite sem contato (resposta anônima) nunca é bloqueado", async () => {
    const s = await survey(A);
    for (let i = 0; i < 2; i++) expect((await db.query("insert into survey_invites (client_id, survey_id) values ($1, $2) returning id", [A.id, s])).rows).toHaveLength(1);
  });
  it("lote de audiência: elegíveis entram, bloqueados são descartados, sem erro", async () => {
    const s = await survey(A);
    const free = [await contact(A), await contact(A)];
    const blocked = await contact(A);
    await nps(A, blocked);
    const ids = [...free, blocked].sort();
    const r = await db.query(
      `insert into survey_invites (client_id, survey_id, contact_id) select $1, $2, x from unnest($3::uuid[]) x returning contact_id`, [A.id, s, ids]);
    expect(r.rows.map((x) => x.contact_id).sort()).toEqual([...free].sort());
    expect(await count(A, blocked)).toBe(1);
  });
  it("quem tem 'conversas' mas não 'nps': o gatilho enxerga survey_invites mesmo sem a pessoa poder lê-la", async () => {
    const c = await contact(A); const s = await survey(A);
    await sv(A, s, c);
    // A pessoa não enxerga survey_invites (RLS)...
    expect((await db.as({ user: onlyChat }, "select id from survey_invites where client_id = $1", [A.id])).rows).toHaveLength(0);
    // ...mas o convite de NPS dela é barrado pela janela, e em contato livre ela cria normalmente.
    expect((await db.as({ user: onlyChat }, "insert into nps_invites (client_id, contact_id) values ($1, $2) returning id", [A.id, c])).rows).toHaveLength(0);
    const livre = await contact(A);
    expect((await db.as({ user: onlyChat }, "insert into nps_invites (client_id, contact_id) values ($1, $2) returning id", [A.id, livre])).rows).toHaveLength(1);
  });
  it("a pessoa de A não consegue convidar contato de B (RLS continua valendo)", async () => {
    const cb = await contact(B);
    await expect(db.as({ user: A.owner }, "insert into nps_invites (client_id, contact_id) values ($1, $2) returning id", [B.id, cb])).rejects.toThrow();
  });
  it("a função do gatilho não é executável por anon nem authenticated", async () => {
    const r = await db.query("select has_function_privilege('anon', 'public.invite_window_guard()', 'execute') as a, has_function_privilege('authenticated', 'public.invite_window_guard()', 'execute') as u");
    expect(r.rows[0]).toEqual({ a: false, u: false });
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("corrida real entre duas conexões (Supabase completo)", () => {
  async function twoClients() {
    const { Client } = await import("pg");
    const mk = async () => { const k = new Client({ connectionString: process.env.TEST_DATABASE_URL }); await k.connect(); await k.query("set search_path = public, extensions"); return k; };
    return [await mk(), await mk()];
  }
  // k1 insere e segura a transação aberta; k2 tenta o mesmo contato e fica esperando a trava; só então k1 confirma.
  async function race(insert1: (k: unknown) => Promise<{ rowCount: number | null }>, insert2: (k: unknown) => Promise<{ rowCount: number | null }>) {
    const [k1, k2] = await twoClients();
    try {
      await k1.query("begin"); await k2.query("begin");
      const first = await insert1(k1);
      let second2Done = false;
      const second = insert2(k2).then((r) => { second2Done = true; return r; });
      await new Promise((r) => setTimeout(r, 400));
      expect(second2Done).toBe(false); // está esperando a trava do primeiro: a corrida é real
      await k1.query("commit");
      const secondResult = await second;
      await k2.query("commit");
      return [first.rowCount, secondResult.rowCount];
    } finally { await k1.end(); await k2.end(); }
  }

  it("duas inserções simultâneas para o mesmo contato e empresa: só uma é aceita", async () => {
    const c = await contact(A);
    const ins = (k: unknown) => (k as { query: (s: string, p: unknown[]) => Promise<{ rowCount: number | null }> }).query("insert into nps_invites (client_id, contact_id) values ($1, $2)", [A.id, c]);
    expect(await race(ins, ins)).toEqual([1, 0]);
    expect(await count(A, c)).toBe(1);
  });
  it("NPS e pesquisa personalizada concorrentes: só uma é aceita", async () => {
    const c = await contact(A); const s = await survey(A);
    type K = { query: (s: string, p: unknown[]) => Promise<{ rowCount: number | null }> };
    const r = await race((k) => (k as K).query("insert into nps_invites (client_id, contact_id) values ($1, $2)", [A.id, c]), (k) => (k as K).query("insert into survey_invites (client_id, survey_id, contact_id) values ($1, $2, $3)", [A.id, s, c]));
    expect(r).toEqual([1, 0]);
    expect(await count(A, c)).toBe(1);
  });
  it("contatos diferentes ao mesmo tempo: ambas aceitas, sem esperar uma pela outra", async () => {
    const c1 = await contact(A); const c2 = await contact(A);
    const [k1, k2] = await twoClients();
    try {
      await k1.query("begin"); await k2.query("begin");
      await k1.query("insert into nps_invites (client_id, contact_id) values ($1, $2)", [A.id, c1]);
      const r2 = await k2.query("insert into nps_invites (client_id, contact_id) values ($1, $2)", [A.id, c2]); // não bloqueia
      expect(r2.rowCount).toBe(1);
      await k1.query("commit"); await k2.query("commit");
    } finally { await k1.end(); await k2.end(); }
  });
});
