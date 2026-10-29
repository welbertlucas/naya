// Migração 20261214000026: o primeiro contato do cliente fica registrado uma vez (data e canal), por qualquer caminho de entrada, e só pelo servidor; o retroativo; e o rollback.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
const raiz = process.cwd();
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000026_primeiro_contato.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000026_primeiro_contato.down.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const erro = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
const primeiro = async (id: string) => (await db.query("select first_contact_at, first_contact_channel from contacts where id = $1", [id])).rows[0] as { first_contact_at: Date | null; first_contact_channel: string | null };
const contato = async (nome: string) => (await db.query("insert into contacts (client_id, name) values ($1, $2) returning id", [A.id, nome])).rows[0].id as string;
const conversa = async (contactId: string) => (await db.query("insert into conversations (client_id, contact_id, channel_id) values ($1, $2, $3) returning id", [A.id, contactId, A.ids.channel])).rows[0].id as string;
const msg = (conv: string, direction: "in" | "out", author: string, at: string) =>
  db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, body, created_at, external_id) values ($1, $2, $3, $4, $5, 'oi', $6, $7)", [A.id, conv, A.ids.channel, direction, author, at, randomUUID()]);

beforeAll(async () => { db = await openDb(); A = await company(db, "PA"); }, 90000);
afterAll(async () => db?.close());

describe("registro do primeiro contato", () => {
  it("contato que nunca escreveu fica sem registro; a primeira mensagem DELE grava a data e o canal; as seguintes não mudam nada", async () => {
    const c = await contato("Aluno novo");
    expect(await primeiro(c)).toEqual({ first_contact_at: null, first_contact_channel: null });
    const v = await conversa(c);
    await msg(v, "in", "contato", "2026-10-10T10:00:00Z");
    const p = await primeiro(c);
    expect(new Date(p.first_contact_at as Date).toISOString()).toBe("2026-10-10T10:00:00.000Z");
    expect(p.first_contact_channel).toBe("simulado"); // o tipo do canal da fixture
    await msg(v, "in", "contato", "2026-10-20T10:00:00Z");
    expect(new Date((await primeiro(c)).first_contact_at as Date).toISOString()).toBe("2026-10-10T10:00:00.000Z");
  });
  it("o que a Naya, a equipe ou o sistema mandam (saída) não conta como primeiro contato", async () => {
    const c = await contato("Só recebeu");
    const v = await conversa(c);
    for (const author of ["ia", "equipe", "sistema"]) await msg(v, "out", author, "2026-10-11T10:00:00Z");
    expect((await primeiro(c)).first_contact_at).toBeNull();
    await msg(v, "in", "contato", "2026-10-12T10:00:00Z");
    expect((await primeiro(c)).first_contact_at).not.toBeNull();
  });
  it("cada contato tem o seu: a mensagem de um não marca o outro", async () => {
    const a = await contato("A"), b = await contato("B");
    await msg(await conversa(a), "in", "contato", "2026-10-13T10:00:00Z");
    expect((await primeiro(a)).first_contact_at).not.toBeNull();
    expect((await primeiro(b)).first_contact_at).toBeNull();
  });
  it("um valor já gravado nunca é sobrescrito: o gatilho só preenche quando o campo está vazio", async () => {
    const c = await contato("Manual");
    await db.query("update contacts set first_contact_at = '2020-01-01T00:00:00Z', first_contact_channel = 'manual' where id = $1", [c]);
    await msg(await conversa(c), "in", "contato", "2026-10-14T10:00:00Z");
    expect(new Date((await primeiro(c)).first_contact_at as Date).toISOString()).toBe("2020-01-01T00:00:00.000Z");
  });
  it("a função do gatilho não é executável por anon nem por authenticated", async () => {
    expect(await erro(db.as("anon", "select public.messages_first_contact()"))).toMatch(/permission denied|does not exist/);
    expect(await erro(db.as({ user: A.owner }, "select public.messages_first_contact()"))).toMatch(/permission denied|does not exist/);
  });
});

describe("retroativo e rollback", () => {
  it("o retroativo dá a data da PRIMEIRA mensagem do contato, só para quem escreveu, sem mexer em quem já tinha", async () => {
    await db.query("begin");
    try {
      const antigo = await contato("Antigo"), nunca = await contato("Nunca escreveu"), jaTinha = await contato("Já tinha");
      const v = await conversa(antigo);
      await msg(v, "in", "contato", "2026-09-01T10:00:00Z");
      await msg(v, "in", "contato", "2026-09-05T10:00:00Z");
      await msg(await conversa(nunca), "out", "equipe", "2026-09-02T10:00:00Z");
      await msg(await conversa(jaTinha), "in", "contato", "2026-09-03T10:00:00Z");
      await db.query("update contacts set first_contact_at = null, first_contact_channel = null where id = any($1)", [[antigo, nunca, jaTinha]]);
      await db.query("update contacts set first_contact_at = '2020-02-02T00:00:00Z', first_contact_channel = 'x' where id = $1", [jaTinha]);
      // roda só o trecho retroativo da migration
      const retro = SUBIDA.slice(SUBIDA.indexOf("update public.contacts c set first_contact_at = f.at"));
      await roda(retro);
      expect(new Date((await primeiro(antigo)).first_contact_at as Date).toISOString()).toBe("2026-09-01T10:00:00.000Z");
      expect((await primeiro(nunca)).first_contact_at).toBeNull();
      expect(new Date((await primeiro(jaTinha)).first_contact_at as Date).toISOString()).toBe("2020-02-02T00:00:00.000Z");
    } finally { await db.query("rollback"); }
  });
  it("a descida remove o gatilho e as colunas; subir de novo restaura o registro", async () => {
    await db.query("begin");
    try {
      await roda(DESCIDA);
      expect(Number((await db.query("select count(*)::int as n from information_schema.columns where table_name = 'contacts' and column_name in ('first_contact_at', 'first_contact_channel')")).rows[0].n)).toBe(0);
      expect(Number((await db.query("select count(*)::int as n from pg_trigger where tgname = 'messages_first_contact'")).rows[0].n)).toBe(0);
      await roda(SUBIDA);
      expect(Number((await db.query("select count(*)::int as n from information_schema.columns where table_name = 'contacts' and column_name = 'first_contact_at'")).rows[0].n)).toBe(1);
    } finally { await db.query("rollback"); }
  });
});
