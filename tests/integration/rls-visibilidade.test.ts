// Linha de base da RLS: quem enxerga, atualiza e apaga o quê, em TODA tabela do schema public que tem client_id.
//
// Serve de rede de segurança para qualquer mudança nas policies (ex.: trocar has_perm(client_id, 'x') por uma forma
// que o Postgres avalia uma vez por consulta, em vez de uma vez por linha). A matriz é gravada em
// __snapshots__/rls-visibilidade.json; o teste falha se QUALQUER célula mudar, e lista as diferenças.
// Só se atualiza o arquivo de propósito: UPDATE_RLS_SNAPSHOT=1 npm run test:integration -- rls-visibilidade
//
// Para cada tabela × pessoa × empresa (A ou B) registra:
//   s = linhas que a pessoa LÊ     u = linhas que ela consegue ATUALIZAR (update set client_id = client_id)
//   d = linhas que ela consegue APAGAR           (número de linhas, ou "ERR" se o banco recusar o comando)
// Tudo roda em transação desfeita no fim (db.as), então nada fica gravado.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, PERMISSION_DENIED, type TestDb, type Who } from "./db";
import { company, type Company, staffUser } from "./fixtures";

const SNAPSHOT = join(process.cwd(), "tests", "integration", "__snapshots__", "rls-visibilidade.json");

let db: TestDb;
let A: Company;
let B: Company;
let actors: Record<string, Who>;
let tables: string[];

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "RA");
  B = await company(db, "RB");
  // Um membro da empresa A com um perfil sem nenhuma permissão: só enxerga o que "pertencer à empresa" libera.
  const noPerm = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [noPerm, `sem-perm-${noPerm.slice(0, 8)}@teste.naya`]);
  const roleId = (await db.query("insert into roles (client_id, name, perms) values ($1, 'Sem permissões', '{}') returning id", [A.id])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Sem permissões')", [A.id, noPerm, roleId]);
  actors = {
    "dono A": { user: A.owner },
    "recepção A": { user: A.reception },
    "sem permissões A": { user: noPerm },
    "dono B": { user: B.owner },
    "equipe Naya": { user: await staffUser(db) },
    visitante: "anon",
  };
  tables = (await db.query(
    `select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
       and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'client_id' and not a.attisdropped)
     order by 1`,
  )).rows.map((r) => String(r.t));
}, 120000);
afterAll(async () => db?.close());

type Cell = { s: number | "ERR"; u: number | "ERR"; d: number | "ERR" };

async function cell(who: Who, table: string, clientId: string): Promise<Cell> {
  const run = async (sql: string, count: boolean): Promise<number | "ERR"> => {
    try {
      const r = await db.as(who, sql);
      return count ? Number(r.rows[0].n) : r.rowCount;
    } catch (e) {
      // Visitante: só vale como "recusado" a recusa de permissão do banco; qualquer outro erro derruba o teste.
      if (who === "anon" && !PERMISSION_DENIED.test((e as Error).message)) throw e;
      return "ERR";
    }
  };
  return {
    s: await run(`select count(*)::int as n from "${table}" where client_id = '${clientId}'`, true),
    u: await run(`update "${table}" set client_id = client_id where client_id = '${clientId}'`, false),
    d: await run(`delete from "${table}" where client_id = '${clientId}'`, false),
  };
}

describe("RLS: matriz de visibilidade (linha de base)", () => {
  it("cobre as tabelas esperadas e as duas empresas têm dados de exemplo", async () => {
    expect(tables.length).toBeGreaterThan(50);
    const vazias: string[] = [];
    for (const t of tables) {
      const n = (await db.query(`select count(*)::int as n from "${t}" where client_id = '${A.id}'`)).rows[0].n as number;
      if (n === 0) vazias.push(t);
    }
    // Tabelas sem linha de exemplo não provam nada sobre leitura; o teste de isolamento já cobra fixture completa.
    expect(vazias, `tabelas sem dados da empresa A: ${vazias.join(", ")}`).toEqual([]);
  });

  it("ninguém de fora lê, atualiza ou apaga dados de outra empresa; quem é de dentro só faz o que a permissão libera (igual ao snapshot)", async () => {
    const matrix: Record<string, Record<string, Cell>> = {};
    for (const t of tables) {
      matrix[t] = {};
      for (const [name, who] of Object.entries(actors)) {
        matrix[t][`${name} → empresa A`] = await cell(who, t, A.id);
        matrix[t][`${name} → empresa B`] = await cell(who, t, B.id);
      }
    }

    if (process.env.UPDATE_RLS_SNAPSHOT === "1" || !existsSync(SNAPSHOT)) {
      mkdirSync(dirname(SNAPSHOT), { recursive: true });
      writeFileSync(SNAPSHOT, `${JSON.stringify(matrix, null, 1)}\n`);
      return;
    }
    const expected = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as typeof matrix;
    const diffs: string[] = [];
    for (const t of new Set([...Object.keys(expected), ...Object.keys(matrix)])) {
      for (const k of new Set([...Object.keys(expected[t] ?? {}), ...Object.keys(matrix[t] ?? {})])) {
        const a = JSON.stringify(expected[t]?.[k]);
        const b = JSON.stringify(matrix[t]?.[k]);
        if (a !== b) diffs.push(`${t} | ${k}: esperado ${a} / obtido ${b}`);
      }
    }
    expect(diffs.slice(0, 30), `${diffs.length} célula(s) da matriz mudaram`).toEqual([]);
  }, 600000);

  it("regras que não podem mudar nunca: visitante não vê nada, e a empresa B não vê nada da A (nem escreve)", async () => {
    const semEfeito = (v: number | "ERR") => v === 0 || v === "ERR"; // 0 linhas ou comando recusado
    for (const t of tables) {
      for (const clientId of [A.id, B.id]) {
        const anon = await cell("anon", t, clientId);
        expect([anon.s, anon.u, anon.d].every(semEfeito), `${t}: visitante = ${JSON.stringify(anon)}`).toBe(true);
      }
      const bOnA = await cell(actors["dono B"], t, A.id);
      expect([bOnA.s, bOnA.u, bOnA.d].every(semEfeito), `${t}: dono B sobre A = ${JSON.stringify(bOnA)}`).toBe(true);
    }
  }, 600000);
});
