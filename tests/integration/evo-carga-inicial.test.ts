// Migração 20261214000042: colunas da carga inicial do espelho do EVO; o rollback tira e a subida reaplica.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";

let db: TestDb;
const DESCIDA = readFileSync(join(process.cwd(), "supabase", "rollbacks", "20261214000042_evo_carga_inicial.down.sql"), "utf8");
const SUBIDA = readFileSync(join(process.cwd(), "supabase", "migrations", "20261214000042_evo_carga_inicial.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const colunas = async () => (await db.query("select column_name, column_default, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'evo_connectors' and column_name in ('mirror_loaded', 'mirror_tick_at') order by column_name")).rows as { column_name: string; column_default: string | null; is_nullable: string }[];

beforeAll(async () => { db = await openDb(); });
afterAll(async () => db?.close());

describe("carga inicial do espelho do EVO", () => {
  it("conector novo começa sem a carga feita; rollback tira as colunas e a subida reaplica", async () => {
    expect(await colunas()).toEqual([
      { column_name: "mirror_loaded", column_default: "false", is_nullable: "NO" },
      { column_name: "mirror_tick_at", column_default: null, is_nullable: "YES" },
    ]);
    await roda(DESCIDA);
    expect(await colunas()).toEqual([]);
    await roda(SUBIDA);
    expect(await colunas()).toHaveLength(2);
  });
});
