// Busca híbrida do Cérebro (Etapa 5A): trechos dos documentos, busca por palavras e por significado, isolamento.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

// Vetor de teste: 1.536 números, com o valor "v" na posição "at" (o resto zero).
const vec = (at: number, v = 1) => `[${Array.from({ length: 1536 }, (_, i) => (i === at ? v : 0)).join(",")}]`;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "BA");
  B = await company(db, "BB");
  const long = Array.from({ length: 30 }, (_, i) => `Parágrafo ${i + 1}: aceitamos Pix, cartão de crédito e débito em até três vezes sem juros na clínica.`).join("\n");
  await db.query("insert into brain_documents (client_id, name, kind, status, content) values ($1, 'Manual', 'texto', 'pronto', $2)", [A.id, long]);
  await db.query("insert into brain_items (client_id, layer, key, question, answer) values ($1, 'operations', 'estacionamento_teste', 'Tem estacionamento?', 'Sim, estacionamento gratuito no subsolo.')", [A.id]);
  await db.query("insert into brain_items (client_id, layer, key, question, answer) values ($1, 'operations', 'estacionamento_teste', 'Tem estacionamento?', 'Não temos estacionamento.')", [B.id]);
}, 60000);
afterAll(async () => db?.close());

describe("Busca híbrida do Cérebro", () => {
  it("documento grande vira vários trechos de até ~1.000 caracteres, cortados em parágrafo", async () => {
    const rows = (await db.query("select content from brain_chunks where client_id = $1 and document_id is not null order by id", [A.id])).rows;
    expect(rows.length).toBeGreaterThan(2);
    for (const r of rows) expect(String(r.content).length).toBeLessThanOrEqual(1000 + "Manual: ".length);
    expect(String(rows[0].content)).toMatch(/juros na clínica\.$/);
  });
  it("texto curto fica num pedaço só; texto vazio não gera nada", async () => {
    expect((await db.query("select public.brain_split('Oi, tudo bem?') as p")).rows.map((r) => r.p)).toEqual(["Oi, tudo bem?"]);
    expect((await db.query("select public.brain_split('   ') as p")).rows).toEqual([]);
  });
  it("documento desligado sai da busca", async () => {
    await db.query("update brain_documents set active = false where client_id = $1", [A.id]);
    expect((await db.query("select count(*)::int n from brain_chunks where client_id = $1 and document_id is not null", [A.id])).rows[0].n).toBe(0);
    await db.query("update brain_documents set active = true where client_id = $1", [A.id]);
  });
  it("por palavras: acha com qualquer palavra da pergunta, em português (estaciona ~ estacionamento)", async () => {
    const rows = (await db.query("select title, keyword_rank from public.brain_search($1, 'onde posso estacionar o carro?')", [A.id])).rows;
    expect(rows[0]?.title).toBe("Tem estacionamento?");
    expect(rows[0]?.keyword_rank).toBe(1);
  });
  it("por significado: o vetor mais parecido sobe, mesmo sem palavra em comum", async () => {
    const item = (await db.query("select c.id from brain_chunks c join brain_items i on i.id = c.item_id where c.client_id = $1 and i.key = 'estacionamento_teste'", [A.id])).rows[0].id;
    await db.query("update brain_chunks set embedding = $2 where id = $1", [item, vec(7)]);
    const rows = (await db.query("select title, semantic_rank, similarity from public.brain_search($1, 'xyz', $2::extensions.vector)", [A.id, vec(7)])).rows;
    expect(rows[0]).toMatchObject({ title: "Tem estacionamento?", semantic_rank: 1 });
    expect(Number(rows[0].similarity)).toBeCloseTo(1);
  });
  it("uma empresa nunca acha trechos da outra, nem pedindo o id dela", async () => {
    const own = (await db.as({ user: A.owner }, "select content from public.brain_search($1, 'estacionamento')", [A.id])).rows;
    expect(own.map((r) => r.content).join()).toContain("gratuito");
    const other = (await db.as({ user: A.owner }, "select content from public.brain_search($1, 'estacionamento')", [B.id])).rows;
    expect(other).toEqual([]);
    await expect(db.as("anon", "select * from public.brain_search($1, 'estacionamento')", [A.id])).rejects.toThrow();
  });
});
