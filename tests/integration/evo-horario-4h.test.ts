// Migração 20261214000041: conector EVO novo começa a leitura diária às 4h; o rollback volta o padrão para 7h.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";

let db: TestDb;
const DESCIDA = readFileSync(join(process.cwd(), "supabase", "rollbacks", "20261214000041_evo_horario_4h.down.sql"), "utf8");
const SUBIDA = readFileSync(join(process.cwd(), "supabase", "migrations", "20261214000041_evo_horario_4h.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const padrao = async () => String((await db.query("select column_default from information_schema.columns where table_schema = 'public' and table_name = 'evo_connectors' and column_name = 'run_hour'")).rows[0].column_default);

beforeAll(async () => { db = await openDb(); });
afterAll(async () => db?.close());

describe("horário padrão do conector EVO", () => {
  it("novo conector lê às 4h; rollback volta para 7h e a subida reaplica", async () => {
    expect(await padrao()).toBe("4");
    await roda(DESCIDA);
    expect(await padrao()).toBe("7");
    await roda(SUBIDA);
    expect(await padrao()).toBe("4");
  });
});
