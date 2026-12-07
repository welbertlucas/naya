// F57 (3), migrações 20261214000039 e 20261214000040: o resumo da conversa (conversations.summary) só para quem tem a permissão "conversas".
// A coluna não é legível direto pela API; quem pode usa public.conversation_summaries. As outras colunas e as contagens seguem iguais.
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
const ler = (...p: string[]) => readFileSync(join(raiz, "supabase", ...p), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const RESUMO = "Cliente quer saber do plano anual";

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `F57R ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
const resumos = async (quem: string, alvo = A.id, ids = [A.ids.conversation]) =>
  (await db.as({ user: U[quem] }, "select conversation_id, summary from public.conversation_summaries($1, $2)", [alvo, ids])).rows;
const erroDe = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "RA");
  B = await company(db, "RB");
  await db.query("update conversations set summary = $2, status = 'humano' where id = $1", [A.ids.conversation, RESUMO]);
  await db.query("update conversations set summary = 'Resumo da B' where id = $1", [B.ids.conversation]);
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  U["marketing"] = await entrar("Marketing", PROFILE_PRESETS.find((x) => x.name === "Marketing")!.perms);
  U["profissional"] = await entrar("Profissional", PROFILE_PRESETS.find((x) => x.name === "Profissional")!.perms);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 90000);
afterAll(async () => db?.close());

describe("a coluna do resumo", () => {
  it("authenticated não lê summary direto; lê todas as outras colunas (inclusive as que vierem a ser criadas, se a migração lembrar do grant)", async () => {
    const cols = (await db.query(`select column_name, has_column_privilege('authenticated', 'public.conversations', column_name, 'select') as pode
      from information_schema.columns where table_schema = 'public' and table_name = 'conversations'`)).rows as { column_name: string; pode: boolean }[];
    expect(cols.length).toBeGreaterThan(10);
    for (const c of cols) expect(c.pode, c.column_name).toBe(c.column_name !== "summary");
    expect(Boolean((await db.query("select has_column_privilege('anon', 'public.conversations', 'summary', 'select') as p")).rows[0].p)).toBe(false);
  });
  it("pedir summary direto dá erro de permissão, até para o dono; as outras colunas seguem como antes", async () => {
    for (const q of ["dono", "marketing"]) {
      expect(await erroDe(db.as({ user: U[q] }, "select summary from conversations where client_id = $1", [A.id])), q).toMatch(/permission denied/);
      expect((await db.as({ user: U[q] }, "select id, status, protocol, last_message_at from conversations where client_id = $1", [A.id])).rows.length, q).toBe(1);
    }
  });
  it("a equipe da empresa ainda consegue mudar a conversa e limpar o resumo (devolver para a IA), sem precisar ler a coluna", async () => {
    const r = await db.as({ user: U["recepção"] }, "update conversations set status = 'ia', assignee = null, summary = null where id = $1 and client_id = $2 returning id, status", [A.ids.conversation, A.id]);
    expect(r.rows).toEqual([{ id: A.ids.conversation, status: "ia" }]);
  });
});

describe("conversation_summaries", () => {
  it("devolve o resumo para quem tem conversas e para a equipe Naya", async () => {
    for (const q of ["dono", "recepção", "equipe Naya"]) expect(await resumos(q), q).toEqual([{ conversation_id: A.ids.conversation, summary: RESUMO }]);
  });
  it("não devolve nada para quem não tem conversas", async () => {
    for (const q of ["marketing", "profissional"]) expect(await resumos(q), q).toEqual([]);
  });
  it("isolamento: outra empresa não lê o resumo da A, nem passando o id da A nem os ids da conversa da A com a própria empresa", async () => {
    expect(await resumos("dono de outra empresa")).toEqual([]);
    expect(await resumos("dono de outra empresa", B.id, [A.ids.conversation])).toEqual([]);
    expect(await resumos("dono", A.id, [B.ids.conversation])).toEqual([]);
    expect(await resumos("dono de outra empresa", B.id, [B.ids.conversation])).toEqual([{ conversation_id: B.ids.conversation, summary: "Resumo da B" }]);
  });
  it("visitante (anon) não executa a função", async () => {
    expect(await erroDe(db.as("anon", "select * from public.conversation_summaries($1, $2)", [A.id, [A.ids.conversation]]))).toMatch(/permission denied/);
  });
});

describe("rollback", () => {
  it("as descidas devolvem a leitura direta e removem a função; subir de novo funciona", async () => {
    await db.query("begin");
    try {
      await roda(ler("rollbacks", "20261214000040_f57_resumo_coluna.down.sql"));
      await roda(ler("rollbacks", "20261214000039_f57_resumo_leitura.down.sql"));
      expect(Boolean((await db.query("select has_column_privilege('authenticated', 'public.conversations', 'summary', 'select') as p")).rows[0].p)).toBe(true);
      expect((await db.query("select to_regprocedure('public.conversation_summaries(uuid, uuid[])') as f")).rows[0].f).toBeNull();
      await roda(ler("migrations", "20261214000039_f57_resumo_leitura.sql"));
      await roda(ler("migrations", "20261214000040_f57_resumo_coluna.sql"));
      expect(Boolean((await db.query("select has_column_privilege('authenticated', 'public.conversations', 'summary', 'select') as p")).rows[0].p)).toBe(false);
      expect(Boolean((await db.query("select has_column_privilege('authenticated', 'public.conversations', 'status', 'select') as p")).rows[0].p)).toBe(true);
    } finally { await db.query("rollback"); }
  });
});
