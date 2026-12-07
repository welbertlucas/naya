// F66: azure_usage_month soma o uso do mês no banco (sem o limite de 1.000 linhas da busca), por empresa ou de todas,
// e só o servidor a executa: empresa nenhuma lê o uso das outras por ela.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
type Soma = { speech_chars: string; listen_ms: string; translation_chars: string };
let a0: Soma;
let b0: Soma;
const d = (agora: Soma, antes: Soma, k: keyof Soma) => Number(agora[k]) - Number(antes[k]); // as empresas de teste já trazem algum uso
const soma = async (target: string | null) =>
  (await db.query("select * from azure_usage_month($1::uuid)", [target])).rows[0] as Soma;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "F66A");
  B = await company(db, "F66B");
  a0 = await soma(A.id);
  b0 = await soma(B.id);
  // 1.500 falas de 10 caracteres na A (mais que as 1.000 linhas que a busca antiga devolvia), áudio ouvido e tradução.
  await db.query("insert into speech_usage (client_id, chars, lang) select $1, 10, 'pt-BR' from generate_series(1, 1500)", [A.id]);
  await db.query("insert into speech_usage (client_id, chars, lang, audio_ms) values ($1, 0, 'ouvir:pt-BR', 60000)", [A.id]);
  await db.query("insert into translation_usage (client_id, chars, to_lang) values ($1, 700, 'en')", [A.id]);
  await db.query("insert into speech_usage (client_id, chars, lang) values ($1, 25, 'pt-BR')", [B.id]);
  // Uso do mês passado não conta.
  await db.query("insert into speech_usage (client_id, chars, lang, created_at) values ($1, 99999, 'pt-BR', now() - interval '40 days')", [A.id]);
}, 60000);
afterAll(async () => { await db?.close(); });

describe("F66: azure_usage_month", () => {
  it("soma tudo do mês da empresa, acima de 1.000 linhas, sem o mês passado", async () => {
    const a = await soma(A.id);
    expect(d(a, a0, "speech_chars")).toBe(15_000);
    expect(d(a, a0, "listen_ms")).toBe(60_000);
    expect(d(a, a0, "translation_chars")).toBe(700);
  });
  it("por empresa: a soma de uma não inclui a outra", async () => {
    expect(d(await soma(B.id), b0, "speech_chars")).toBe(25);
  });
  it("sem empresa, soma todas (teto geral)", async () => {
    expect(Number((await soma(null)).speech_chars)).toBeGreaterThanOrEqual(15_025);
  });
  it("só o servidor executa: usuário logado e visitante são recusados", async () => {
    expect(await rejects(db.as({ user: A.owner }, "select * from azure_usage_month($1::uuid)", [B.id]))).toMatch(/permission denied for function azure_usage_month/);
    expect(await rejects(db.as("anon", "select * from azure_usage_month()"))).toMatch(/permission denied for function azure_usage_month/);
  });
});
