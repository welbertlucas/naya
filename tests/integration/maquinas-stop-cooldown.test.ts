// F40 (parte 1): colunas stop_when e cooldown_days das máquinas personalizadas (limites, só personalizada, RLS) e o cooldown
// no spawn das execuções. O "parar quando" é reconferido pelo motor na hora do envio (tests/unit/maquinas-motor.test.ts).
// A corrida real entre duas conexões só roda no Supabase completo (TEST_DATABASE_URL): o PGlite tem uma única conexão.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let managerA: string;
let managerB: string;

async function manager(c: Company, tag: string) {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `gerente-${tag}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("select id from roles where client_id = $1 and name = 'Gerente'", [c.id])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Gerente')", [c.id, id, role]);
  return id;
}
beforeAll(async () => {
  db = await openDb();
  A = await company(db, "SA");
  B = await company(db, "SB");
  managerA = await manager(A, "a");
  managerB = await manager(B, "b");
}, 60000);
afterAll(async () => db?.close());

let seq = 0;
const STEPS = [{ delay_minutes: 0, text: "Oi" }, { delay_minutes: 60, text: "De novo" }];
async function machine(c: Company, over: { cooldown?: number | null; stop?: string[] | null; trigger?: string } = {}) {
  const id = String((await db.query(
    "insert into automations (client_id, kind, name, trigger_event, layer, channels, steps, active, cooldown_days, stop_when) values ($1, 'personalizada', $2, $3, 'depois', '{whatsapp}', $4, true, $5, $6) returning id",
    [c.id, `Máquina ${++seq}`, over.trigger ?? "compareceu", JSON.stringify(STEPS), over.cooldown ?? null, over.stop ?? null],
  )).rows[0].id);
  return id;
}
const contact = async (c: Company) => String((await db.query("insert into contacts (client_id, name) values ($1, 'C') returning id", [c.id])).rows[0].id);
const spawn = (c: Company, contactId: string, key: string, event = "compareceu") =>
  db.query("select custom_machines_spawn($1, $2, $3, null, null, $4)", [c.id, event, contactId, key]);
const runs = async (automation: string, contactId?: string) =>
  Number((await db.query("select count(*) n from automation_runs where automation_id = $1 and ($2::uuid is null or contact_id = $2)", [automation, contactId ?? null])).rows[0].n);
const rejects = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as Error).message; } return ""; };
const PER_EVENT = STEPS.length; // 2 passos × 1 canal

describe("Colunas: limites, só personalizada e RLS", () => {
  it("aceita stop_when válido e cooldown de 0 a 365; nulos continuam valendo (sem nada configurado)", async () => {
    const id = await machine(A, { stop: ["respondeu", "agendamento_mudou"], cooldown: 30 });
    expect((await db.query("select stop_when, cooldown_days from automations where id = $1", [id])).rows[0]).toEqual({ stop_when: ["respondeu", "agendamento_mudou"], cooldown_days: 30 });
    await machine(A, { cooldown: 0 });
    await machine(A, { cooldown: 365 });
    await machine(A);
  });
  it("recusa condição desconhecida e cooldown fora de 0 a 365", async () => {
    expect(await rejects(machine(A, { stop: ["abriu_email"] }))).toMatch(/automations_stop_cooldown_check/);
    expect(await rejects(machine(A, { cooldown: 366 }))).toMatch(/automations_stop_cooldown_check/);
    expect(await rejects(machine(A, { cooldown: -1 }))).toMatch(/automations_stop_cooldown_check/);
  });
  it("máquinas de sistema não usam essas colunas", async () => {
    expect(await rejects(db.query("update automations set cooldown_days = 5 where client_id = $1 and kind = 'nps'", [A.id]))).toMatch(/automations_stop_cooldown_check/);
    expect(await rejects(db.query("update automations set stop_when = '{respondeu}' where client_id = $1 and kind = 'nps'", [A.id]))).toMatch(/automations_stop_cooldown_check/);
  });
  it("o Gerente da empresa altera a sua máquina; o da outra empresa não toca nela", async () => {
    const id = await machine(A);
    expect((await db.as({ user: managerA }, "update automations set cooldown_days = 10, stop_when = '{respondeu}' where id = $1 returning id", [id])).rows).toHaveLength(1);
    expect((await db.as({ user: managerB }, "update automations set cooldown_days = 99 where id = $1 returning id", [id])).rows).toHaveLength(0);
    // (db.as desfaz tudo no fim: o valor continua o original, nunca o 99 da outra empresa)
    expect((await db.query("select cooldown_days from automations where id = $1", [id])).rows[0].cooldown_days).toBeNull();
  });
});

describe("Cooldown no spawn", () => {
  it("dentro do intervalo, outro evento do mesmo contato não cria execuções; o mesmo evento repetido continua idempotente", async () => {
    const m = await machine(A, { cooldown: 7 }); const c = await contact(A);
    await spawn(A, c, "e1");
    expect(await runs(m, c)).toBe(PER_EVENT);
    await spawn(A, c, "e2");
    expect(await runs(m, c)).toBe(PER_EVENT); // bloqueado pelo cooldown
    await spawn(A, c, "e1");
    expect(await runs(m, c)).toBe(PER_EVENT); // idempotência
  });
  it("fora do intervalo (execução anterior criada há mais de N dias): cria de novo", async () => {
    const m = await machine(A, { cooldown: 7 }); const c = await contact(A);
    await spawn(A, c, "e1");
    await db.query("update automation_runs set created_at = now() - interval '8 days' where automation_id = $1", [m]);
    await spawn(A, c, "e2");
    expect(await runs(m, c)).toBe(PER_EVENT * 2);
    await db.query("update automation_runs set created_at = now() - interval '6 days' where automation_id = $1 and event_key = 'e1'", [m]);
    await spawn(A, c, "e3");
    expect(await runs(m, c)).toBe(PER_EVENT * 2); // 6 dias ainda está dentro dos 7
  });
  it("sem cooldown (nulo ou 0), cada evento cria as suas execuções", async () => {
    const m0 = await machine(A, { cooldown: 0 }); const mn = await machine(A, { cooldown: null }); const c = await contact(A);
    await spawn(A, c, "e1"); await spawn(A, c, "e2");
    expect(await runs(m0, c)).toBe(PER_EVENT * 2);
    expect(await runs(mn, c)).toBe(PER_EVENT * 2);
  });
  it("não interfere em outro contato nem em outra máquina do mesmo contato", async () => {
    const withCd = await machine(A, { cooldown: 30, trigger: "faltou" }); const without = await machine(A, { trigger: "faltou" });
    const c1 = await contact(A); const c2 = await contact(A);
    await spawn(A, c1, "e1", "faltou"); await spawn(A, c1, "e2", "faltou"); await spawn(A, c2, "e3", "faltou");
    expect(await runs(withCd, c1)).toBe(PER_EVENT); // só o 1º evento
    expect(await runs(without, c1)).toBe(PER_EVENT * 2); // outra máquina: os dois
    expect(await runs(withCd, c2)).toBe(PER_EVENT); // outro contato: o dele
  });
  it("isolamento entre empresas: a máquina de A não conta execuções de B", async () => {
    const mA = await machine(A, { cooldown: 30, trigger: "cancelou" }); const mB = await machine(B, { cooldown: 30, trigger: "cancelou" });
    const ca = await contact(A); const cb = await contact(B);
    await spawn(A, ca, "e1", "cancelou"); await spawn(B, cb, "e1", "cancelou");
    await spawn(A, ca, "e2", "cancelou");
    expect(await runs(mA, ca)).toBe(PER_EVENT);
    expect(await runs(mB, cb)).toBe(PER_EVENT);
    expect(await runs(mA, cb)).toBe(0);
  });
  it("máquina desligada ou arquivada não cria nada (cooldown não muda isso)", async () => {
    const m = await machine(A, { cooldown: 7, trigger: "compareceu" }); const c = await contact(A);
    await db.query("update automations set active = false where id = $1", [m]);
    await spawn(A, c, "e1");
    expect(await runs(m, c)).toBe(0);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("Corrida real entre duas conexões: cooldown (Supabase completo)", () => {
  async function twoClients() {
    const { Client } = await import("pg");
    const mk = async () => { const k = new Client({ connectionString: process.env.TEST_DATABASE_URL }); await k.connect(); await k.query("set search_path = public, extensions"); return k; };
    return [await mk(), await mk()];
  }
  const sql = "select custom_machines_spawn($1, 'compareceu', $2, null, null, $3)";

  it("dois eventos simultâneos do mesmo contato na mesma máquina com cooldown: só um cria execuções", async () => {
    const m = await machine(A, { cooldown: 30 }); const c = await contact(A);
    const [k1, k2] = await twoClients();
    try {
      await k1.query("begin"); await k2.query("begin");
      await k1.query(sql, [A.id, c, "ev1"]);
      let done = false;
      const second = k2.query(sql, [A.id, c, "ev2"]).then(() => { done = true; });
      await new Promise((r) => setTimeout(r, 400));
      expect(done).toBe(false); // espera a trava do primeiro: a corrida é real
      await k1.query("commit");
      await second;
      await k2.query("commit");
    } finally { await k1.end(); await k2.end(); }
    expect(await runs(m, c)).toBe(PER_EVENT);
  });
  it("contatos diferentes na mesma máquina não esperam um pelo outro", async () => {
    const m = await machine(A, { cooldown: 30 }); const c1 = await contact(A); const c2 = await contact(A);
    const [k1, k2] = await twoClients();
    try {
      await k1.query("begin"); await k2.query("begin");
      await k1.query(sql, [A.id, c1, "ev1"]);
      await k2.query(sql, [A.id, c2, "ev2"]); // não bloqueia
      await k1.query("commit"); await k2.query("commit");
    } finally { await k1.end(); await k2.end(); }
    expect(await runs(m)).toBe(PER_EVENT * 2);
  });
});
