// F44: gateway_instances (migração 20261205000006): uma instância por canal, isolamento por empresa, escrita só pelo servidor,
// e a tabela não tem onde guardar QR nem credencial.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
beforeAll(async () => {
  db = await openDb();
  A = await company(db, "A");
  B = await company(db, "B");
});
afterAll(() => db.close());

const novoCanal = async (c: Company, ext: string) =>
  String((await db.query("insert into channels (client_id, kind, name, external_id) values ($1, 'whatsapp_gateway', 'Canal', $2) returning id", [c.id, ext])).rows[0].id);

describe("gateway_instances", () => {
  it("não tem coluna para QR, chave nem token", async () => {
    const cols = (await db.query("select column_name from information_schema.columns where table_name = 'gateway_instances'")).rows.map((r) => String(r.column_name));
    expect(cols.sort()).toEqual(["channel_id", "client_id", "connected_at", "created_at", "down_alert_at", "down_since", "driver", "id", "instance_name", "status"]); // down_*: F47 (aviso de queda)
  });
  it("uma instância por canal e nome único por driver; status e driver validados", async () => {
    const ch = await novoCanal(A, `gw-a-${A.id}`);
    await db.query("insert into gateway_instances (client_id, channel_id, instance_name) values ($1, $2, 'ensaio2-a')", [A.id, ch]);
    await rejects(db.query("insert into gateway_instances (client_id, channel_id, instance_name) values ($1, $2, 'outra')", [A.id, ch]));
    const ch2 = await novoCanal(A, `gw-a2-${A.id}`);
    await rejects(db.query("insert into gateway_instances (client_id, channel_id, instance_name) values ($1, $2, 'ensaio2-a')", [A.id, ch2]));
    await rejects(db.query("insert into gateway_instances (client_id, channel_id, instance_name, status) values ($1, $2, 'x1', 'qualquer')", [A.id, ch2]));
    await rejects(db.query("insert into gateway_instances (client_id, channel_id, instance_name, driver) values ($1, $2, 'x2', 'waha')", [A.id, ch2]));
    await rejects(db.query("insert into gateway_instances (client_id, channel_id, instance_name) values ($1, $2, 'com espaço')", [A.id, ch2]));
  });
  it("instância da empresa A não aponta para canal da empresa B", async () => {
    const chB = await novoCanal(B, `gw-b-${B.id}`);
    await rejects(db.query("insert into gateway_instances (client_id, channel_id, instance_name) values ($1, $2, 'cruzada')", [A.id, chB]));
  });
  it("o dono lê só a da própria empresa; recepção e visitante não leem; ninguém grava pela sessão", async () => {
    const n = async (who: { user: string } | "anon", c: Company) => Number((await db.as(who, "select count(*)::int as n from gateway_instances where client_id = $1", [c.id])).rows[0].n);
    expect(await n({ user: A.owner }, A)).toBeGreaterThan(0);
    expect(await n({ user: A.owner }, B)).toBe(0);
    expect(await n({ user: A.reception }, A)).toBe(0);
    await rejects(db.as({ user: A.owner }, "insert into gateway_instances (client_id, channel_id, instance_name) values ($1, $2, 'sessao')", [A.id, A.ids.channel]));
    await rejects(db.as({ user: A.owner }, "update gateway_instances set status = 'erro' where client_id = $1", [A.id]));
    await rejects(db.as({ user: A.owner }, "delete from gateway_instances where client_id = $1", [A.id]));
  });
});
