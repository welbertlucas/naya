// Gestão de etiquetas: contar, renomear/juntar e apagar valem só para a própria empresa e só com a permissão 'clientes'.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const contact = (clientId: string, name: string, tags: string[]) =>
  db.query("insert into contacts (client_id, name, tags) values ($1, $2, $3) returning id", [clientId, name, tags]);
// Chama a função como a pessoa logada, lê o resultado como administrador dentro da mesma transação e desfaz tudo no fim
// (o `db.as` do projeto desfaz antes de dar para conferir o efeito de uma escrita).
async function callThenRead(user: string, call: string, params: unknown[], clientId: string, name: string) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated" })]);
    await db.query("set local role authenticated");
    const r = await db.query(call, params);
    await db.query("reset role");
    return { result: r.rows[0], tags: (await db.query("select tags from contacts where client_id = $1 and name = $2", [clientId, name])).rows[0]?.tags as string[] };
  } finally { await db.query("rollback"); }
}
const tagsOf = async (clientId: string, name: string) => (await db.query("select tags from contacts where client_id = $1 and name = $2", [clientId, name])).rows[0]?.tags as string[];

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "ETA");
  B = await company(db, "ETB");
  await contact(A.id, "Ana", ["vip", "novo"]);
  await contact(A.id, "Bia", ["vip"]);
  await contact(A.id, "Caio", ["vip", "vip-gold"]);
  await contact(B.id, "Dora", ["vip"]);
}, 60000);
afterAll(async () => db?.close());

describe("etiquetas: contagem", () => {
  it("conta só as etiquetas da própria empresa", async () => {
    const r = await db.as({ user: A.owner }, "select tag, n::int from contact_tag_counts($1)", [A.id]);
    expect(r.rows).toEqual([{ tag: "vip", n: 3 }, { tag: "novo", n: 1 }, { tag: "vip-gold", n: 1 }]);
  });
  it("outra empresa não conta as etiquetas da A, e visitante não conta nada", async () => {
    await rejects(db.as({ user: B.owner }, "select * from contact_tag_counts($1)", [A.id]));
    await rejects(db.as("anon", "select * from contact_tag_counts($1)", [A.id]));
  });
});

describe("etiquetas: renomear e juntar", () => {
  it("renomear troca a etiqueta em todos os contatos da empresa (e só neles)", async () => {
    const r = await callThenRead(A.owner, "select rename_contact_tag($1, 'novo', ' Recém-Chegado ') as n", [A.id], A.id, "Ana");
    expect(r.result.n).toBe(1);
    expect(r.tags).toEqual(["recém-chegado", "vip"]);
    expect(await tagsOf(B.id, "Dora")).toEqual(["vip"]);
  });
  it("renomear para um nome que já existe junta as duas, sem repetir", async () => {
    const r = await callThenRead(A.owner, "select rename_contact_tag($1, 'vip-gold', 'vip') as n", [A.id], A.id, "Caio");
    expect(r.tags).toEqual(["vip"]);
  });
  it("nome vazio é recusado", async () => {
    await rejects(db.as({ user: A.owner }, "select rename_contact_tag($1, 'vip', '   ')", [A.id]));
  });
  it("outra empresa não renomeia as etiquetas da A", async () => {
    await rejects(db.as({ user: B.owner }, "select rename_contact_tag($1, 'vip', 'hackeado')", [A.id]));
    expect(await tagsOf(A.id, "Bia")).toEqual(["vip"]);
  });
});

describe("etiquetas: apagar", () => {
  it("apaga a etiqueta de todos os contatos da empresa, sem mexer nos contatos nem nas outras empresas", async () => {
    const r = await callThenRead(A.owner, "select delete_contact_tag($1, 'vip') as n", [A.id], A.id, "Bia");
    expect(r.result.n).toBe(3);
    expect(r.tags).toEqual([]);
    expect(await tagsOf(B.id, "Dora")).toEqual(["vip"]);
  });
  it("outra empresa não apaga as etiquetas da A", async () => {
    await rejects(db.as({ user: B.owner }, "select delete_contact_tag($1, 'novo')", [A.id]));
    expect(await tagsOf(A.id, "Ana")).toEqual(["vip", "novo"]);
  });
});
