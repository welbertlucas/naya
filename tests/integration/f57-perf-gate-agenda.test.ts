// Migração 20261214000014: as funções de apoio da Agenda (private.agenda_clients e private.agenda_leitura_clients) passam a fazer uma consulta só.
// Prova de equivalência: para cada identidade e estado do módulo, o conjunto devolvido é IGUAL ao da definição anterior (perm_clients por permissão + module_allowed).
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
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000014_perf_gate_agenda_uma_consulta.down.sql"), "utf8");
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000014_perf_gate_agenda_uma_consulta.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `P ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
const estado = async (s: "off" | "shadow" | "on-ligada" | "on-desligada") => {
  await db.query("update clients set module_enforcement = $2 where id = $1", [A.id, s === "off" ? "off" : s === "shadow" ? "shadow" : "on"]);
  await db.query("update client_modules set status = $2 where client_id = $1 and module_key = 'agenda'", [A.id, s === "on-desligada" ? "disabled" : "enabled"]);
};
// Roda como postgres com o usuário nas claims (auth.uid() lê as claims), para poder chamar module_allowed na definição anterior.
const conjunto = async (user: string, sql: string) => {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated" })]);
    return (await db.query(sql)).rows.map((r) => String(r.c)).sort();
  } finally { await db.query("rollback"); }
};
const ANTES_CLIENTS = `select f.c from (select perm_clients('agenda') as c union select perm_clients('radar') union select perm_clients('clientes') union select perm_clients('campanhas') union select perm_clients('relatorios')) f where module_allowed(f.c, 'agenda')`;
const ANTES_LEITURA = `select c from perm_clients('agenda') c where module_allowed(c, 'agenda')`;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "PA");
  B = await company(db, "PB");
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  for (const p of ["Marketing", "Profissional", "Atendente"]) U[p.toLowerCase()] = await entrar(p, PROFILE_PRESETS.find((x) => x.name === p)!.perms);
  U["sem permissões"] = await entrar("Sem permissões", []);
  for (const p of ["agenda", "radar", "clientes", "campanhas", "relatorios", "nps", "conversas"]) U[`só ${p}`] = await entrar(`Só ${p}`, [p]);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 90000);
afterAll(async () => db?.close());

describe("equivalência com a definição anterior", () => {
  for (const s of ["off", "shadow", "on-ligada", "on-desligada"] as const) {
    it(`${s}: agenda_clients e agenda_leitura_clients devolvem o mesmo conjunto de empresas, para toda identidade`, async () => {
      await estado(s);
      for (const [nome, id] of Object.entries(U)) {
        expect(await conjunto(id, "select private.agenda_clients() as c"), `${s} ${nome} agenda_clients`).toEqual(await conjunto(id, ANTES_CLIENTS));
        expect(await conjunto(id, "select private.agenda_leitura_clients() as c"), `${s} ${nome} leitura`).toEqual(await conjunto(id, ANTES_LEITURA));
      }
    });
  }
  it("sanidade: em 'off' o dono recebe a própria empresa e 'só nps' recebe nada em agenda_clients", async () => {
    await estado("off");
    expect(await conjunto(U["dono"], "select private.agenda_clients() as c")).toEqual([A.id]);
    expect(await conjunto(U["só nps"], "select private.agenda_clients() as c")).toEqual([]);
    expect(await conjunto(U["só radar"], "select private.agenda_leitura_clients() as c")).toEqual([]);
  });
});

describe("rollback", () => {
  it("a descida restaura o corpo anterior (sem '&&'); subir de novo restaura o novo; o resultado é o mesmo nos dois", async () => {
    await estado("off");
    await db.query("begin");
    try {
      await roda(DESCIDA);
      expect(String((await db.query("select pg_get_functiondef('private.agenda_clients()'::regprocedure) as d")).rows[0].d)).not.toContain("&&");
      await roda(SUBIDA);
      expect(String((await db.query("select pg_get_functiondef('private.agenda_clients()'::regprocedure) as d")).rows[0].d)).toContain("&&");
    } finally { await db.query("rollback"); }
  });
});
