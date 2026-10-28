// Migração 20261214000024 (H1 e H2 do desenho do conector EVO): a view contact_crm ganha as colunas do EVO e o aniversário usa também a data do EVO.
// Quem enxerga o quê: situação, contrato, passagem e aniversário para quem tem radar, clientes ou campanhas; dívida só para quem tem campanhas (o dono tem todas), a equipe Naya e o servidor.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, staffUser, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let CONTATO = "";
let ENDPOINT = "";
const U: Record<string, string> = {};
const raiz = process.cwd();
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000024_evo_condicoes_radar.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000024_evo_condicoes_radar.down.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const HOJE = "(now() at time zone 'America/Sao_Paulo')::date";

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `EVOR ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
// quem = null lê como servidor (sem db.as, que abre a própria transação e desfaria a do teste): usado onde o teste altera dados dentro de begin/rollback.
const linha = async (quem: string | null, contato = CONTATO) => {
  const sql = "select evo_ativo, evo_dias_contrato, evo_dias_sem_passagem, evo_devendo, days_to_birthday from contact_crm where id = $1";
  const r = quem ? await db.as({ user: U[quem] }, sql, [contato]) : await db.query(sql, [contato]);
  return r.rows[0] as { evo_ativo: boolean | null; evo_dias_contrato: number | null; evo_dias_sem_passagem: number | null; evo_devendo: boolean | null; days_to_birthday: number | null } | undefined;
};
const colunas = async () => (await db.query("select attname from pg_attribute where attrelid = 'public.contact_crm'::regclass and attnum > 0 and not attisdropped order by attnum")).rows.map((r) => r.attname as string);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "XA");
  B = await company(db, "XB");
  CONTATO = A.ids.contact;
  ENDPOINT = (await db.query("select endpoint_id from evo_connectors where client_id = $1", [A.id])).rows[0].endpoint_id as string;
  // O aluno do espelho: ativo, contrato acaba em 10 dias, última passagem há 20 dias. A dívida em aberto do contato vem de uma integração do tipo EVO.
  await db.query(`update evo_members set active = true, last_access_date = ${HOJE} - 20, membership_end = ${HOJE} + 10 where client_id = $1 and contact_id = $2`, [A.id, CONTATO]);
  await db.query("update integration_endpoints set kind = 'evo' where id = $1", [ENDPOINT]);
  U["dono"] = A.owner;
  U["só radar"] = await entrar("SoRadar", ["radar"]);
  U["só campanhas"] = await entrar("SoCampanhas", ["campanhas"]);
  U["só conversas"] = await entrar("SoConversas", ["conversas"]);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 90000);
afterAll(async () => db?.close());

describe("colunas novas", () => {
  it("as quatro colunas do EVO vêm no fim da lista, depois de created_at", async () => {
    expect((await colunas()).slice(-5)).toEqual(["created_at", "evo_ativo", "evo_dias_contrato", "evo_dias_sem_passagem", "evo_devendo"]);
  });
  it("o dono vê a situação, os dias de contrato e de passagem e a dívida", async () => {
    expect(await linha("dono")).toMatchObject({ evo_ativo: true, evo_dias_contrato: 10, evo_dias_sem_passagem: 20, evo_devendo: true });
  });
  it("contato que não é aluno do EVO fica com tudo nulo e sem dívida", async () => {
    const outro = (await db.query("insert into contacts (client_id, name) values ($1, 'Não é aluno') returning id", [A.id])).rows[0].id as string;
    expect(await linha("dono", outro)).toMatchObject({ evo_ativo: null, evo_dias_contrato: null, evo_dias_sem_passagem: null, evo_devendo: false });
  });
  it("contrato que já acabou dá dias negativos; passagem de hoje dá zero", async () => {
    await db.query("begin");
    try {
      await db.query(`update evo_members set membership_end = ${HOJE} - 3, last_access_date = ${HOJE} where contact_id = $1`, [CONTATO]);
      expect(await linha(null)).toMatchObject({ evo_dias_contrato: -3, evo_dias_sem_passagem: 0 });
    } finally { await db.query("rollback"); }
  });
});

describe("quem enxerga o quê (H2)", () => {
  it("quem só tem radar vê situação, contrato e passagem, mas a dívida nunca aparece", async () => {
    expect(await linha("só radar")).toMatchObject({ evo_ativo: true, evo_dias_contrato: 10, evo_dias_sem_passagem: 20, evo_devendo: false });
  });
  it("quem só tem campanhas vê as outras condições e a dívida", async () => {
    expect(await linha("só campanhas")).toMatchObject({ evo_ativo: true, evo_dias_contrato: 10, evo_dias_sem_passagem: 20, evo_devendo: true });
  });
  it("a equipe Naya e o servidor veem tudo; quem não tem radar, clientes nem campanhas (só conversas) lê o contato, mas sem nada do EVO", async () => {
    expect(await linha("equipe Naya")).toMatchObject({ evo_ativo: true, evo_devendo: true });
    await db.query("begin");
    try {
      await db.query("set local role service_role");
      expect((await db.query("select evo_devendo from contact_crm where id = $1", [CONTATO])).rows[0]).toEqual({ evo_devendo: true });
    } finally { await db.query("rollback"); }
    expect(await linha("só conversas")).toMatchObject({ evo_ativo: null, evo_dias_contrato: null, evo_dias_sem_passagem: null, evo_devendo: false });
  });
  it("outra empresa não enxerga nada desta; a portaria não vaza nem a contagem", async () => {
    expect(await linha("dono de outra empresa")).toBeUndefined();
    const n = (await db.as({ user: U["dono de outra empresa"] }, "select count(*)::int as n from contact_crm where client_id = $1 and evo_devendo", [A.id])).rows[0].n;
    expect(n).toBe(0);
  });
  it("dívida de integração que não é EVO (webhook) ou lista que não está em aberto não conta como 'devendo no EVO'", async () => {
    await db.query("begin");
    try {
      await db.query("update integration_endpoints set kind = 'webhook' where id = $1", [ENDPOINT]);
      expect((await linha(null))?.evo_devendo).toBe(false);
      await db.query("update integration_endpoints set kind = 'evo' where id = $1", [ENDPOINT]);
      expect((await linha(null))?.evo_devendo).toBe(true);
      await db.query("update dispatch_items set status = 'cancelado' where client_id = $1 and contact_id = $2", [A.id, CONTATO]);
      expect((await linha(null))?.evo_devendo).toBe(false);
    } finally { await db.query("rollback"); }
  });
  it("evo_members continua legível só por quem tem configuracoes e a equipe Naya; as portarias (schema private, fora da API) só devolvem o que cada perfil já veria pela view", async () => {
    expect(Number((await db.as({ user: U["só radar"] }, "select count(*)::int as n from evo_members")).rows[0].n)).toBe(0);
    expect(Number((await db.as({ user: U["só campanhas"] }, "select count(*)::int as n from evo_members")).rows[0].n)).toBe(0);
    const n = async (quem: string, view: string) => Number((await db.as({ user: U[quem] }, `select count(*)::int as n from private.${view} where client_id = $1`, [A.id])).rows[0].n); // sempre da empresa A (a B tem os dados dela)
    expect(await n("só radar", "evo_members_gate"), "radar: membros").toBeGreaterThan(0);
    expect(await n("só radar", "evo_debtors_gate"), "radar: dívida").toBe(0);
    expect(await n("só campanhas", "evo_debtors_gate"), "campanhas: dívida").toBeGreaterThan(0);
    expect(await n("só conversas", "evo_members_gate")).toBe(0);
    expect(await n("dono de outra empresa", "evo_members_gate")).toBe(0);
    expect(await n("dono de outra empresa", "evo_debtors_gate")).toBe(0);
    const cols = (await db.query("select column_name from information_schema.columns where table_schema = 'private' and table_name = 'evo_members_gate' order by ordinal_position")).rows.map((r) => r.column_name);
    expect(cols).toEqual(["contact_id", "client_id", "active", "birth_md", "last_access_date", "membership_end", "updated_at"]); // nada de nome de plano, status do contrato nem termos
  });
});

describe("aniversário com a data do EVO", () => {
  it("sem aniversário no cadastro, usa o mês e o dia do EVO; com aniversário no cadastro, o do cadastro vale", async () => {
    await db.query("begin");
    try {
      const md = (await db.query(`select to_char(${HOJE} + 5, 'MM-DD') as md`)).rows[0].md as string;
      await db.query("update evo_members set birth_md = $2 where contact_id = $1", [CONTATO, md]);
      await db.query("update contacts set birthday = null where id = $1", [CONTATO]);
      expect((await linha(null))?.days_to_birthday).toBe(5);
      await db.query(`update contacts set birthday = (${HOJE} + 40) - interval '30 years' where id = $1`, [CONTATO]);
      expect((await linha(null))?.days_to_birthday).toBe(40);
    } finally { await db.query("rollback"); }
  });
  it("aniversário que já passou este ano vale para o ano que vem", async () => {
    await db.query("begin");
    try {
      const md = (await db.query(`select to_char(${HOJE} - 1, 'MM-DD') as md`)).rows[0].md as string;
      await db.query("update evo_members set birth_md = $2 where contact_id = $1", [CONTATO, md]);
      await db.query("update contacts set birthday = null where id = $1", [CONTATO]);
      const d = (await linha(null))?.days_to_birthday as number;
      expect(d).toBeGreaterThanOrEqual(363);
      expect(d).toBeLessThanOrEqual(365);
    } finally { await db.query("rollback"); }
  });
});

describe("rollback", () => {
  it("a descida tira as colunas do EVO e as portarias, devolve o aniversário só do cadastro e mantém created_at; subir de novo funciona", async () => {
    await db.query("begin");
    try {
      await roda(DESCIDA);
      const sem = await colunas();
      expect(sem.at(-1)).toBe("created_at");
      expect(sem.some((c) => c.startsWith("evo_"))).toBe(false);
      expect(Number((await db.query("select count(*)::int as n from pg_views where schemaname = 'private' and viewname like 'evo_%'")).rows[0].n)).toBe(0);
      const privs = (await db.query("select has_table_privilege('authenticated', 'public.contact_crm', 'select') as a, has_table_privilege('service_role', 'public.contact_crm', 'select') as s")).rows[0];
      expect(privs).toEqual({ a: true, s: true });
      await roda(SUBIDA);
      expect((await colunas()).at(-1)).toBe("evo_devendo");
    } finally { await db.query("rollback"); }
  });
});
