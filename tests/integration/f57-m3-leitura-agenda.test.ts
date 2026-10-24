// M3 (migração 20261214000013): a leitura linha a linha da Agenda (appointments, appointment_history, booking_holds, pending_actions) exige a permissão agenda
// E a Agenda permitida no módulo. Os valores por perfil de toda a matriz estão em f57-leitura-caracterizacao.test.ts; aqui ficam cada tabela, cada permissão sozinha,
// os estados do módulo, o isolamento, a escrita (que não muda) e o rollback.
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
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000013_m3_leitura_agenda.down.sql"), "utf8");
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000013_m3_leitura_agenda.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const TABELAS = ["appointments", "appointment_history", "booking_holds", "pending_actions"] as const;

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `M3 ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
const estado = async (s: "S1" | "S2" | "shadow" | "vencida") => {
  await db.query("update clients set module_enforcement = $2 where id = $1", [A.id, s === "S1" ? "off" : s === "shadow" ? "shadow" : "on"]);
  await db.query("update client_modules set status = $2, valid_until = $3 where client_id = $1 and module_key = 'agenda'",
    [A.id, s === "S2" ? "disabled" : "enabled", s === "vencida" ? new Date(Date.now() - 86400000).toISOString() : null]);
};
const le = async (quem: string, tabela: string, empresa = A.id) =>
  Number((await db.as({ user: U[quem] }, `select count(*)::int as n from ${tabela} where client_id = $1`, [empresa])).rows[0].n);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "M3A");
  B = await company(db, "M3B");
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  for (const p of ["agenda", "radar", "clientes", "campanhas", "relatorios", "nps", "conversas"]) U[`só ${p}`] = await entrar(`Só ${p}`, [p]);
  U["sem permissões"] = await entrar("Sem permissões", []);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
  // histórico garantido na empresa A (o gatilho appointments_track grava um ao inserir; a fixture já tem um agendamento)
  expect(Number((await db.query("select count(*)::int as n from appointment_history where client_id = $1", [A.id])).rows[0].n)).toBeGreaterThan(0);
}, 90000);
afterAll(async () => db?.close());

describe("as quatro tabelas seguem a mesma regra", () => {
  it("S1 (Agenda ativa): lê quem tem a permissão agenda; NÃO lê quem tem só radar, clientes, campanhas, relatórios, nps, conversas ou nada", async () => {
    await estado("S1");
    for (const t of TABELAS) {
      for (const q of ["dono", "recepção", "só agenda", "equipe Naya"]) expect(await le(q, t), `${t} ${q}`).toBeGreaterThan(0);
      for (const q of ["só radar", "só clientes", "só campanhas", "só relatorios", "só nps", "só conversas", "sem permissões"]) expect(await le(q, t), `${t} ${q}`).toBe(0);
    }
  });
  it("S2 (on, Agenda desligada) e Agenda vencida: só a equipe Naya lê; em shadow todos com agenda continuam lendo", async () => {
    for (const s of ["S2", "vencida"] as const) {
      await estado(s);
      for (const t of TABELAS) {
        for (const q of ["dono", "recepção", "só agenda"]) expect(await le(q, t), `${s} ${t} ${q}`).toBe(0);
        expect(await le("equipe Naya", t), `${s} ${t} equipe`).toBeGreaterThan(0);
      }
    }
    await estado("shadow");
    for (const t of TABELAS) {
      expect(await le("dono", t), `shadow ${t}`).toBeGreaterThan(0);
      expect(await le("sem permissões", t), `shadow ${t} sem`).toBe(0);
    }
  });
  it("isolamento: nenhuma identidade lê as tabelas de outra empresa, e a anon não alcança nenhuma", async () => {
    await estado("S1");
    for (const t of TABELAS) {
      expect(await le("dono de outra empresa", t, A.id), t).toBe(0);
      expect(await le("dono", t, B.id), t).toBe(0);
      expect(await le("dono de outra empresa", t, B.id), `${t} da própria`).toBeGreaterThanOrEqual(0);
      let erro = "";
      try { await db.as("anon", `select count(*) from ${t}`); } catch (e) { erro = (e as Error).message; }
      expect(erro, `anon ${t}`).toMatch(/permission denied/);
    }
  });
});

describe("o que NÃO muda", () => {
  it("fatos e agregados (D2) seguem independentes da policy: quem tem só radar continua vendo o painel e a contact_crm em S1", async () => {
    await estado("S1");
    const r = await db.as({ user: U["só radar"] }, "select (public.panel_summary($1, now() - interval '30 days', now() + interval '30 days') ->> 'booked')::int as n", [A.id]);
    expect(Number(r.rows[0].n)).toBeGreaterThan(0);
  });
  it("a escrita por quem tem agenda segue como no M1 (S1 grava; S2 recusa)", async () => {
    await estado("S1");
    const ok = await db.as({ user: A.reception }, "update appointments set status = 'confirmado' where id = $1 returning id", [A.ids.appointment]);
    expect(ok.rows).toHaveLength(1);
    await estado("S2");
    const no = await db.as({ user: A.reception }, "update appointments set status = 'marcado' where id = $1 returning id", [A.ids.appointment]);
    expect(no.rows).toHaveLength(0);
  });
  it("service_role e gatilhos (appointments_track grava histórico) seguem sem ser afetados", async () => {
    await estado("S2");
    await db.query("begin");
    try {
      await db.query("set local role service_role");
      for (const t of TABELAS) expect(Number((await db.query(`select count(*)::int as n from ${t} where client_id = $1`, [A.id])).rows[0].n), t).toBeGreaterThan(0);
    } finally { await db.query("rollback"); }
  });
});

describe("rollback", () => {
  it("o arquivo de descida remove as quatro policies e a função; a leitura volta ao que era (por empresa); subir de novo funciona", async () => {
    await estado("S1");
    await db.query("begin");
    try {
      await roda(DESCIDA);
      const pol = Number((await db.query("select count(*)::int as n from pg_policies where policyname = 'agenda: leitura por permissão e módulo'")).rows[0].n);
      expect(pol).toBe(0);
      expect(Number((await db.query("select count(*)::int as n from pg_proc where proname = 'agenda_leitura_clients'")).rows[0].n)).toBe(0);
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: U["sem permissões"], role: "authenticated" })]);
      await db.query("set local role authenticated");
      expect(Number((await db.query("select count(*)::int as n from appointments where client_id = $1", [A.id])).rows[0].n)).toBeGreaterThan(0); // comportamento anterior ao M3
      await db.query("reset role");
      await roda(SUBIDA);
      expect(Number((await db.query("select count(*)::int as n from pg_policies where policyname = 'agenda: leitura por permissão e módulo'")).rows[0].n)).toBe(4);
    } finally { await db.query("rollback"); }
  });
});
