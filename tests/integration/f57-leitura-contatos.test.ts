// F57, fase 2 (migração 20261214000011): a leitura de contacts, contact_identities e contact_memory exige uma das permissões clientes, conversas, agenda, radar ou
// campanhas (ou ser da equipe Naya). A escrita, o isolamento entre empresas e o service_role não mudam. Banco de verdade (PGlite ou Supabase local).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROFILE_PRESETS } from "@/lib/profiles";
import { CONTACT_READ_PERMS } from "@/lib/read-access";
import { openDb, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const U: Record<string, string> = {};
const MIGRACAO = readFileSync(join(process.cwd(), "supabase", "migrations", "20261214000011_f57_leitura_contatos.sql"), "utf8");
const TABELAS = ["contacts", "contact_identities", "contact_memory"] as const;

const preset = (nome: string) => PROFILE_PRESETS.find((p) => p.name === nome)!.perms;
const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `F57c ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};

// Quem DEVE ler os contatos da empresa A depois da migração.
const LE: string[] = ["dono", "gerente", "atendente", "recepção", "profissional", "marketing", "equipe Naya"];
const NAO_LE: string[] = ["sem permissões", "só nps", "só relatórios", "só automações", "só questionários", "dono de outra empresa"];

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "FC");
  B = await company(db, "FD");
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  U["gerente"] = await entrar("Gerente", preset("Gerente"));
  U["atendente"] = await entrar("Atendente", preset("Atendente"));
  U["profissional"] = await entrar("Profissional", preset("Profissional"));
  U["marketing"] = await entrar("Marketing", preset("Marketing"));
  U["sem permissões"] = await entrar("Sem permissões", []);
  U["só nps"] = await entrar("Só nps", ["nps"]);
  U["só relatórios"] = await entrar("Só relatórios", ["relatorios"]);
  U["só automações"] = await entrar("Só automações", ["automacoes"]);
  U["só questionários"] = await entrar("Só questionários", ["questionarios"]);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 60000);
afterAll(async () => db?.close());

const conta = async (quem: string, tabela: string, empresa = A.id) => {
  try { return Number((await db.as({ user: U[quem] }, `select count(*)::int as n from ${tabela} where client_id = $1`, [empresa])).rows[0].n); } catch { return -1; }
};

describe("leitura de contatos por permissão", () => {
  it.each(LE)("%s lê contatos, identidades e memória da empresa A", async (quem) => {
    for (const t of TABELAS) expect(await conta(quem, t), `${quem} em ${t}`).toBeGreaterThan(0);
  });
  it.each(NAO_LE)("%s não lê nenhuma das três tabelas da empresa A (zero linhas, sem erro)", async (quem) => {
    for (const t of TABELAS) expect(await conta(quem, t), `${quem} em ${t}`).toBe(0);
  });
  it("a lista de permissões do banco é a mesma de src/lib/read-access.ts", () => {
    for (const p of CONTACT_READ_PERMS) expect(MIGRACAO).toContain(`perm_clients('${p}')`);
    expect((MIGRACAO.match(/perm_clients\('/g) ?? []).length).toBe(CONTACT_READ_PERMS.length * TABELAS.length);
  });
  it("cada permissão da lista, sozinha, libera a leitura (e uma fora da lista, não)", async () => {
    for (const p of [...CONTACT_READ_PERMS, "nps"]) {
      const id = await entrar(`Só ${p}`, [p]);
      U[`só ${p}`] = id;
      expect(await conta(`só ${p}`, "contacts"), p).toBe(p === "nps" ? 0 : (await conta("dono", "contacts")));
    }
  });
  it("nenhuma empresa lê contatos da outra (isolamento intacto)", async () => {
    for (const quem of [...LE.filter((x) => x !== "equipe Naya"), ...NAO_LE.filter((x) => x !== "dono de outra empresa")]) {
      for (const t of TABELAS) expect(await conta(quem, t, B.id), `${quem} em ${t} da B`).toBe(0);
    }
    for (const t of TABELAS) expect(await conta("dono de outra empresa", t, B.id), t).toBeGreaterThan(0);
  });
  it("visitante (anon) segue sem nada", async () => {
    let erro = "";
    try { await db.as("anon", "select count(*) from contacts"); } catch (e) { erro = (e as Error).message; }
    expect(erro).toMatch(/permission denied/);
  });
});

describe("o que a migração NÃO muda", () => {
  it("quem tem clientes continua editando contato; quem não tem continua sem poder (a escrita já era por permissão)", async () => {
    await db.query("begin");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: U["atendente"], role: "authenticated" })]);
      await db.query("set local role authenticated");
      const r = await db.query("update contacts set notes = 'f57' where client_id = $1 returning id", [A.id]);
      expect(r.rows.length).toBeGreaterThan(0);
    } finally { await db.query("rollback"); }
    await db.query("begin");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: U["recepção"], role: "authenticated" })]);
      await db.query("set local role authenticated");
      const r = await db.query("update contacts set notes = 'f57' where client_id = $1 returning id", [A.id]);
      expect(r.rows.length).toBe(0); // recepção lê (conversas, agenda), mas não edita (sem clientes)
    } finally { await db.query("rollback"); }
  });
  it("service_role (aplicação com chave de servidor) segue lendo tudo", async () => {
    await db.query("begin");
    try {
      await db.query("set local role service_role");
      const r = await db.query("select count(*)::int as n from contacts where client_id = $1", [A.id]);
      expect(Number(r.rows[0].n)).toBeGreaterThan(0);
    } finally { await db.query("rollback"); }
  });
  it("a view contact_crm (invoker) devolve os contatos de quem pode ler e nada para quem não pode", async () => {
    expect(Number((await db.as({ user: U["atendente"] }, "select count(*)::int as n from contact_crm where client_id = $1", [A.id])).rows[0].n)).toBeGreaterThan(0);
    expect(Number((await db.as({ user: U["marketing"] }, "select count(*)::int as n from contact_crm where client_id = $1", [A.id])).rows[0].n)).toBeGreaterThan(0);
    expect(Number((await db.as({ user: U["sem permissões"] }, "select count(*)::int as n from contact_crm where client_id = $1", [A.id])).rows[0].n)).toBe(0);
  });
  it("o resumo do painel (invoker) para quem lê contatos segue contando contatos novos; para quem não lê, zero (efeito conhecido, ver cabeçalho da migração)", async () => {
    const q = "select coalesce((public.panel_summary($1, now() - interval '30 days', now() + interval '30 days') ->> 'new_contacts')::int, 0) as n";
    expect(Number((await db.as({ user: U["atendente"] }, q, [A.id])).rows[0].n)).toBeGreaterThan(0);
    expect(Number((await db.as({ user: U["só nps"] }, q, [A.id])).rows[0].n)).toBe(0);
  });
});

describe("rollback", () => {
  it("soltar as três policies restaura a leitura por empresa (e dá para reaplicar a migração depois)", async () => {
    await db.query("begin");
    try {
      for (const t of TABELAS) await db.query(`drop policy "contatos: leitura por permissão" on public.${t}`);
      for (const t of TABELAS) {
        // sem as policies, o perfil sem permissões volta a ler por pertencer à empresa
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: U["sem permissões"], role: "authenticated" })]);
        await db.query("set local role authenticated");
        expect(Number((await db.query(`select count(*)::int as n from ${t} where client_id = $1`, [A.id])).rows[0].n), t).toBeGreaterThan(0);
        await db.query("reset role");
      }
    } finally { await db.query("rollback"); }
  });
});
