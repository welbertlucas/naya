// D2 (migração 20261214000012): a visão porteiro private.agenda_appointments e a guarda própria de free_professionals. Os valores por função e perfil estão em
// m3-0-leitura-funcoes-agenda.test.ts; aqui ficam a visão em si, o isolamento, a guarda da disponibilidade, o schema não exposto e o rollback.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROFILE_PRESETS } from "@/lib/profiles";
import { openDb, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const U: Record<string, string> = {};
const raiz = process.cwd();
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000012_d2_visao_porteiro_agenda.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000012_d2_visao_porteiro_agenda.down.sql"), "utf8");
const DESCIDA_M3 = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000013_m3_leitura_agenda.down.sql"), "utf8"); // o M3 usa o schema private: sai antes do D2
const DESCIDA_M2_VISTA = readFileSync(join(process.cwd(), "supabase", "rollbacks", "20261214000022_contact_crm_created_at.down.sql"), "utf8"); // a view ganhou created_at depois do D2: desfaz-se na ordem inversa
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const DESCIDA_F57_TEXTO = readFileSync(join(process.cwd(), "supabase", "rollbacks", "20261214000038_f57_texto_mensagens.down.sql"), "utf8"); // a visão das mensagens também mora no schema private: sai antes
const DESCIDA_EVO_RADAR = readFileSync(join(process.cwd(), "supabase", "rollbacks", "20261214000024_evo_condicoes_radar.down.sql"), "utf8"); // as portarias do Radar dependem destas tabelas: descem antes

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `D2 ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
const estado = async (s: "S1" | "S2") => {
  await db.query("update clients set module_enforcement = $2 where id = $1", [A.id, s === "S1" ? "off" : "on"]);
  await db.query("update client_modules set status = $2 where client_id = $1 and module_key = 'agenda'", [A.id, s === "S1" ? "enabled" : "disabled"]);
};

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "DA");
  B = await company(db, "DB");
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  for (const p of ["Marketing", "Profissional"]) U[p.toLowerCase()] = await entrar(p, PROFILE_PRESETS.find((x) => x.name === p)!.perms);
  U["sem permissões"] = await entrar("Sem permissões", []);
  for (const p of ["agenda", "radar", "clientes", "campanhas", "relatorios", "nps", "conversas"]) U[`só ${p}`] = await entrar(`Só ${p}`, [p]);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 90000);
afterAll(async () => db?.close());

const linhas = async (quem: string, empresa = A.id) => Number((await db.as({ user: U[quem] }, "select count(*)::int as n from private.agenda_appointments where client_id = $1", [empresa])).rows[0].n);

describe("a visão porteiro", () => {
  it("o schema private não está exposto na API (só public e graphql_public)", () => {
    const toml = readFileSync(join(raiz, "supabase", "config.toml"), "utf8");
    expect(toml).toMatch(/schemas\s*=\s*\["public",\s*"graphql_public"\]/);
    expect(toml).not.toMatch(/schemas\s*=\s*\[[^\]]*private/);
  });
  it("anon não alcança nem o schema nem a visão", async () => {
    let erro = "";
    try { await db.as("anon", "select count(*) from private.agenda_appointments"); } catch (e) { erro = (e as Error).message; }
    expect(erro).toMatch(/permission denied/);
  });
  it("em S1 lê quem tem agenda, radar, clientes, campanhas ou relatórios (cada uma sozinha); não lê quem tem só nps, só conversas ou nada", async () => {
    await estado("S1");
    for (const p of ["agenda", "radar", "clientes", "campanhas", "relatorios"]) expect(await linhas(`só ${p}`), p).toBeGreaterThan(0);
    for (const q of ["só nps", "só conversas", "sem permissões"]) expect(await linhas(q), q).toBe(0);
    for (const q of ["dono", "recepção", "marketing", "profissional", "equipe Naya"]) expect(await linhas(q), q).toBeGreaterThan(0);
  });
  it("em S2 (on, Agenda desligada) só a equipe Naya lê; em shadow todos continuam lendo", async () => {
    await estado("S2");
    for (const q of ["dono", "recepção", "marketing", "profissional", "só agenda", "só radar"]) expect(await linhas(q), q).toBe(0);
    expect(await linhas("equipe Naya")).toBeGreaterThan(0);
    await db.query("update clients set module_enforcement = 'shadow' where id = $1", [A.id]);
    for (const q of ["dono", "recepção", "marketing"]) expect(await linhas(q), `shadow ${q}`).toBeGreaterThan(0);
  });
  it("Agenda vencida (valid_until no passado) em on também zera", async () => {
    await estado("S1");
    await db.query("update clients set module_enforcement = 'on' where id = $1", [A.id]);
    await db.query("update client_modules set status = 'enabled', valid_until = now() - interval '1 day' where client_id = $1 and module_key = 'agenda'", [A.id]);
    expect(await linhas("dono")).toBe(0);
    await db.query("update client_modules set valid_until = null where client_id = $1 and module_key = 'agenda'", [A.id]);
    expect(await linhas("dono")).toBeGreaterThan(0);
  });
  it("isolamento: nenhuma identidade lê a Agenda da outra empresa pela visão", async () => {
    await estado("S1");
    expect(await linhas("dono de outra empresa", A.id)).toBe(0);
    expect(await linhas("dono", B.id)).toBe(0);
    expect(await linhas("dono de outra empresa", B.id)).toBeGreaterThan(0);
  });
  it("service_role e sessões sem SET ROLE (editor SQL, cron) leem tudo, como antes", async () => {
    await estado("S2");
    await db.query("begin");
    try {
      await db.query("set local role service_role");
      expect(Number((await db.query("select count(*)::int as n from private.agenda_appointments where client_id = $1", [A.id])).rows[0].n)).toBeGreaterThan(0);
      const r = await db.query("select public.panel_summary($1, now() - interval '30 days', now() + interval '30 days') as r", [A.id]);
      expect(Number((r.rows[0].r as { booked: number }).booked)).toBeGreaterThan(0);
    } finally { await db.query("rollback"); }
    expect(Number((await db.query("select count(*)::int as n from private.agenda_appointments where client_id = $1", [A.id])).rows[0].n)).toBeGreaterThan(0);
  });
  it("a leitura direta de public.appointments é do M3 (f57-m3-leitura-agenda): com a Agenda desligada em on o dono não lê, e a visão continua independente dessa policy", async () => {
    await estado("S2");
    expect(Number((await db.as({ user: A.owner }, "select count(*)::int as n from appointments where client_id = $1", [A.id])).rows[0].n)).toBe(0);
  });
});

describe("free_professionals é disponibilidade: guarda própria, sem 'zero agendamentos = todos livres'", () => {
  const livre = "select * from public.free_professionals($1, now() + interval '5 days', now() + interval '5 days 30 minutes')";
  const ocupada = "select * from public.free_professionals($1, now() + interval '2 days', now() + interval '2 days 30 minutes')";
  const lista = async (quem: string | "service_role", sql: string) => {
    if (quem === "service_role") {
      await db.query("begin");
      try { await db.query("set local role service_role"); return (await db.query(sql, [A.id])).rows.length; } finally { await db.query("rollback"); }
    }
    return (await db.as({ user: U[quem] }, sql, [A.id])).rows.length;
  };
  it("S1: quem tem agenda vê o profissional livre numa janela livre e ocupado numa janela ocupada", async () => {
    await estado("S1");
    for (const q of ["dono", "recepção", "profissional", "só agenda"]) {
      expect(await lista(q, livre), `${q} livre`).toBe(1);
      expect(await lista(q, ocupada), `${q} ocupada`).toBe(0);
    }
  });
  it("S1: quem NÃO tem a permissão agenda recebe lista vazia (e não 'todos livres'), mesmo tendo radar, clientes, campanhas ou relatórios", async () => {
    await estado("S1");
    for (const q of ["marketing", "só radar", "só clientes", "só campanhas", "só relatorios", "só nps", "sem permissões"]) expect(await lista(q, livre), q).toBe(0);
  });
  it("S2 (on, Agenda desligada): lista vazia para todo membro; a equipe Naya e o servidor seguem vendo", async () => {
    await estado("S2");
    for (const q of ["dono", "recepção", "profissional", "só agenda"]) expect(await lista(q, livre), q).toBe(0);
    expect(await lista("equipe Naya", livre)).toBe(1);
    expect(await lista("service_role", livre)).toBe(1); // o agendador público e o assistente usam a chave de servidor
  });
  it("outra empresa não vê os profissionais da A", async () => {
    await estado("S1");
    expect(await lista("dono de outra empresa", livre)).toBe(0);
  });
});

describe("rollback", () => {
  it("o arquivo de descida restaura as 14 funções e a view e remove a visão e o schema; subir de novo funciona", async () => {
    await estado("S1");
    await db.query("begin");
    try {
      await roda(DESCIDA_F57_TEXTO);
      await roda(DESCIDA_EVO_RADAR);
      await roda(DESCIDA_M2_VISTA);
      await roda(DESCIDA_M3);
      await roda(DESCIDA);
      const defs = (await db.query(`select p.proname, pg_get_functiondef(p.oid) as def from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname = any($1)`, [["ads_return", "alerts", "booking_demand", "contact_journey", "contact_summary", "free_professionals", "panel_summary", "report_series",
        "report_customers", "report_offerings", "report_professionals", "report_top_customers", "report_top_visitors", "service_dashboard", "talk_today"]])).rows as { proname: string; def: string }[];
      expect(defs).toHaveLength(15);
      for (const d of defs) expect(d.def, d.proname).not.toMatch(/private\.agenda_appointments/);
      expect(String((await db.query("select pg_get_viewdef('public.contact_crm'::regclass) as d")).rows[0].d)).not.toMatch(/private\./);
      expect(Number((await db.query("select count(*)::int as n from pg_namespace where nspname = 'private'")).rows[0].n)).toBe(0);
      // sem a visão, o perfil sem permissões volta a ler os fatos da Agenda (comportamento anterior ao D2)
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: U["sem permissões"], role: "authenticated" })]);
      await db.query("set local role authenticated");
      const r = await db.query("select public.panel_summary($1, now() - interval '30 days', now() + interval '30 days') as r", [A.id]);
      expect(Number((r.rows[0].r as { booked: number }).booked)).toBeGreaterThan(0);
      await db.query("reset role");
      await roda(SUBIDA);
      expect(Number((await db.query("select count(*)::int as n from pg_namespace where nspname = 'private'")).rows[0].n)).toBe(1);
    } finally { await db.query("rollback"); }
  });
});
