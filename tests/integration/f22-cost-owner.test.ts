// F22: custo da plataforma (vetores, voz, tradução) não entra no teto diário da empresa e aparece no painel da equipe.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, staffUser, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

const spend = async (id: string) => (await db.query("select ai_spend_today($1) as s", [id])).rows[0].s as { cost_micros: number | string; calls: number | string };
const usage = (c: string, task: string, cost: number, owner?: string) =>
  db.query(`insert into ai_usage (client_id, task, provider, model, cost_micros${owner ? ", cost_owner" : ""}) values ($1, $2, 'google', 'm', $3${owner ? ", $4" : ""})`, owner ? [c, task, cost, owner] : [c, task, cost]);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "F22A");
  B = await company(db, "F22B");
});
afterAll(async () => { await db?.close(); });

describe("cost_owner", () => {
  it("o padrão é 'company' e valores fora da lista são recusados", async () => {
    await usage(A.id, "chat", 1000);
    const r = await db.query("select cost_owner from ai_usage where client_id = $1 and cost_micros = 1000", [A.id]);
    expect(r.rows[0].cost_owner).toBe("company");
    await expect(usage(A.id, "chat", 1, "outro")).rejects.toThrow();
  });

  it("o teto diário soma só o custo da empresa; vetores da plataforma ficam de fora", async () => {
    const before = await spend(A.id);
    await usage(A.id, "chat", 5000, "company");
    await usage(A.id, "embed", 900_000, "platform");
    const after = await spend(A.id);
    expect(Number(after.cost_micros) - Number(before.cost_micros)).toBe(5000);
    expect(Number(after.calls) - Number(before.calls)).toBe(1);
  });

  it("outra empresa não soma o custo desta", async () => {
    const b0 = await spend(B.id);
    await usage(A.id, "chat", 7777, "company");
    expect(await spend(B.id)).toEqual(b0);
  });

  it("painel da equipe separa custo das empresas e da plataforma (vetores + voz + tradução)", async () => {
    await db.query("insert into speech_usage (client_id, chars, lang, cost_micros) values ($1, 300, 'pt-BR', 4500)", [B.id]);
    await db.query("insert into translation_usage (client_id, chars, from_lang, to_lang, cost_micros) values ($1, 120, 'es', 'pt', 1200)", [B.id]);
    await usage(B.id, "embed", 200, "platform");
    await usage(B.id, "chat", 3000, "company");
    const staff = await staffUser(db);
    const o = (await db.as({ user: staff }, "select staff_overview(now() - interval '1 day', now() + interval '1 day') as o")).rows[0].o as {
      clients: { id: string; ai_cost_micros: number | string; platform_cost_micros: number | string }[];
      totals: { platform_cost_micros: number | string };
    };
    const row = o.clients.find((c) => c.id === B.id)!;
    expect(Number(row.platform_cost_micros)).toBe(4500 + 1200 + 200);
    expect(Number(row.ai_cost_micros)).toBe(3000);
    expect(Number(o.totals.platform_cost_micros)).toBeGreaterThanOrEqual(5900);
  });

  it("ouvir áudio guarda a duração e o custo; valores negativos são recusados", async () => {
    await db.query("insert into speech_usage (client_id, chars, lang, audio_ms, cost_micros) values ($1, 0, 'ouvir:pt-BR', 12000, 3333)", [A.id]);
    const r = await db.query("select audio_ms, cost_micros from speech_usage where client_id = $1 and lang = 'ouvir:pt-BR'", [A.id]);
    expect(Number(r.rows[0].audio_ms)).toBe(12000);
    await expect(db.query("insert into speech_usage (client_id, chars, lang, audio_ms) values ($1, 0, 'x', -1)", [A.id])).rejects.toThrow();
    await expect(db.query("insert into translation_usage (client_id, chars, to_lang, cost_micros) values ($1, 1, 'pt', -1)", [A.id])).rejects.toThrow();
  });

  it("o custo de ouvir entra no custo da plataforma da empresa, e só nela", async () => {
    const staff = await staffUser(db);
    const run = async () => (await db.as({ user: staff }, "select staff_overview(now() - interval '1 day', now() + interval '1 day') as o")).rows[0].o as { clients: { id: string; platform_cost_micros: number | string }[] };
    const before = Number((await run()).clients.find((c) => c.id === B.id)!.platform_cost_micros);
    await db.query("insert into speech_usage (client_id, chars, lang, audio_ms, cost_micros) values ($1, 0, 'ouvir:pt-BR', 6000, 1667)", [A.id]);
    const after = await run();
    expect(Number(after.clients.find((c) => c.id === B.id)!.platform_cost_micros)).toBe(before);
    expect(Number(after.clients.find((c) => c.id === A.id)!.platform_cost_micros)).toBeGreaterThanOrEqual(1667);
  });

  it("dono de empresa não vê o custo da plataforma de ninguém", async () => {
    const o = (await db.as({ user: A.owner }, "select staff_overview(now() - interval '1 day', now() + interval '1 day') as o")).rows[0].o as { clients: unknown[]; totals: { platform_cost_micros: number | string } };
    expect(o.clients).toEqual([]);
    expect(Number(o.totals.platform_cost_micros)).toBe(0);
  });
});
