// F21: reserve_email_quota / release_email_quota contra um Postgres de verdade (teto diário, teto mensal, aviso, devolução,
// envios simultâneos e papéis). Os contadores são globais (sem empresa), então cada teste limpa a tabela.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";

let db: TestDb;
beforeAll(async () => { db = await openDb(); }, 60000);
afterAll(async () => db?.close());
beforeEach(async () => { await db.query("delete from email_quota_usage"); });

const reserve = async (daily: number, monthly: number, warn = 80) =>
  (await db.query("select * from reserve_email_quota($1, $2, $3)", [daily, monthly, warn])).rows[0] as { ok: boolean; scope: string | null; daily_used: number; monthly_used: number; warn: boolean };
const usage = async () => Object.fromEntries((await db.query("select period, used from email_quota_usage")).rows.map((r) => [String(r.period).slice(0, 1), Number(r.used)]));

describe("Cota global de e-mail (F21)", () => {
  it("reserva até o teto diário e bloqueia o próximo sem gastar nada", async () => {
    for (let i = 0; i < 3; i++) expect((await reserve(3, 100)).ok).toBe(true);
    const r = await reserve(3, 100);
    expect(r.ok).toBe(false);
    expect(r.scope).toBe("daily");
    expect(await usage()).toEqual({ d: 3, m: 3 });
  });

  it("bloqueia pelo teto mensal mesmo com o dia livre", async () => {
    await db.query("insert into email_quota_usage (period, used) values ('m:' || to_char(now() at time zone 'utc', 'YYYY-MM'), 5)");
    const r = await reserve(100, 5);
    expect(r.ok).toBe(false);
    expect(r.scope).toBe("monthly");
    expect(Number(r.monthly_used)).toBe(5);
  });

  it("um dia anterior não conta para hoje, mas conta no mês", async () => {
    await db.query("insert into email_quota_usage (period, used) values ('d:2020-01-01', 99)");
    const r = await reserve(3, 100);
    expect(r.ok).toBe(true);
    expect(Number(r.daily_used)).toBe(1);
  });

  it("avisa ao passar de 80% do teto (dia ou mês) e não antes", async () => {
    const flags: boolean[] = [];
    for (let i = 0; i < 5; i++) flags.push((await reserve(5, 1000)).warn);
    expect(flags).toEqual([false, false, false, true, true]); // 4/5 = 80%
  });

  it("release devolve uma reserva e nunca fica abaixo de zero", async () => {
    await reserve(5, 100);
    await db.query("select release_email_quota()");
    expect(await usage()).toEqual({ d: 0, m: 0 });
    await db.query("select release_email_quota()");
    expect(await usage()).toEqual({ d: 0, m: 0 });
  });

  it("envios simultâneos nunca passam do teto", async () => {
    const results = await Promise.all(Array.from({ length: 25 }, () => reserve(10, 1000)));
    expect(results.filter((r) => r.ok)).toHaveLength(10);
    expect(results.filter((r) => !r.ok)).toHaveLength(15);
    expect((await usage()).d).toBe(10);
  });

  it("só service_role executa e a tabela não é lida por anon/authenticated", async () => {
    for (const role of ["anon", "authenticated"]) {
      const ok = (await db.query("select has_function_privilege($1, 'public.reserve_email_quota(integer, integer, integer)', 'execute') as ok", [role])).rows[0].ok;
      expect(ok, role).toBe(false);
    }
    expect((await db.query("select has_function_privilege('service_role', 'public.reserve_email_quota(integer, integer, integer)', 'execute') as ok")).rows[0].ok).toBe(true);
    expect((await db.query("select relrowsecurity from pg_class where relname = 'email_quota_usage'")).rows[0].relrowsecurity).toBe(true);
  });
});
