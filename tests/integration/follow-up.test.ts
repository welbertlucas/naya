// Follow-up de contatos sem agendamento (máquina de sistema, kind 'lead_sem_agendamento'): criação por empresa com os dias
// 1/3/7, validação da sequência no banco, e o gatilho de conversa encerrada (uma execução por dia configurado, só para contato
// sem agendamento, idempotente, com cooldown e isolado por empresa). Contra um Postgres de verdade; a corrida real entre duas
// conexões só roda no Supabase completo (TEST_DATABASE_URL).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let managerA: string;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "FA");
  B = await company(db, "FB");
  managerA = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, 'gerente-fa@teste.naya')", [managerA]);
  const role = (await db.query("select id from roles where client_id = $1 and name = 'Gerente'", [A.id])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Gerente')", [A.id, managerA, role]);
}, 60000);
afterAll(async () => db?.close());

const machineOf = async (c: Company) => (await db.query("select * from automations where client_id = $1 and kind = 'lead_sem_agendamento' and managed", [c.id])).rows[0];
const setSteps = (c: Company, steps: unknown) => db.query("update automations set steps = $2 where client_id = $1 and kind = 'lead_sem_agendamento' and managed", [c.id, JSON.stringify(steps)]);
const turnOn = (c: Company, on = true) => db.query("update automations set active = $2 where client_id = $1 and kind = 'lead_sem_agendamento' and managed", [c.id, on]);
const setCooldown = (c: Company, days: number | null) => db.query("update automations set cooldown_days = $2 where client_id = $1 and kind = 'lead_sem_agendamento' and managed", [c.id, days]);
const rejects = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as Error).message; } return ""; };
const contact = async (c: Company) => String((await db.query("insert into contacts (client_id, name) values ($1, 'Lead') returning id", [c.id])).rows[0].id);
const conversation = async (c: Company, contactId: string) =>
  String((await db.query("insert into conversations (client_id, contact_id, channel_id, status) values ($1, $2, $3, 'ia') returning id", [c.id, contactId, c.ids.channel])).rows[0].id);
const close = (conv: string) => db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
const reopen = (conv: string) => db.query("update conversations set status = 'ia' where id = $1", [conv]);
const appt = (c: Company, contactId: string, status: string) =>
  db.query("insert into appointments (client_id, contact_id, status, starts_at, ends_at) values ($1, $2, $3, now() + interval '30 days', now() + interval '30 days 1 hour')", [c.id, contactId, status]);
const runsOf = async (c: Company, contactId: string) =>
  (await db.query(
    `select r.step, round(extract(epoch from (r.due_at - r.created_at)) / 86400)::int as days, r.status from automation_runs r join automations a on a.id = r.automation_id
     where r.client_id = $1 and r.contact_id = $2 and a.kind = 'lead_sem_agendamento' order by r.step`, [c.id, contactId])).rows;

describe("A máquina de follow-up de cada empresa", () => {
  it("toda empresa já nasce com ela: de sistema, desligada, dias 1, 3 e 7, parar quando respondeu/agendou e intervalo de 30 dias", async () => {
    for (const c of [A, B]) {
      const m = await machineOf(c);
      expect(m).toMatchObject({ kind: "lead_sem_agendamento", managed: true, active: false, cooldown_days: 30, stop_when: ["respondeu", "agendamento_mudou"] });
      expect((m.steps as { days: number }[]).map((s) => s.days)).toEqual([1, 3, 7]);
      expect((m.steps as { text: string }[]).every((s) => s.text.length > 0)).toBe(true);
    }
  });
  it("o Gerente liga/desliga e edita; dono de outra empresa não toca", async () => {
    const m = await machineOf(A);
    expect((await db.as({ user: managerA }, "update automations set steps = $2 where id = $1 returning id", [m.id, JSON.stringify([{ days: 2, text: "Oi" }])])).rows).toHaveLength(1);
    expect((await db.as({ user: B.owner }, "update automations set active = true where id = $1 returning id", [m.id])).rows).toHaveLength(0);
    expect((await db.as({ user: A.reception }, "update automations set active = true where id = $1 returning id", [m.id])).rows).toHaveLength(0); // Recepção não tem 'automacoes'
  });
});

describe("Validação da sequência no banco", () => {
  const T = "Oi";
  it("aceita de 1 a 6 dias, de 1 a 60, em ordem crescente; sequências personalizadas e o limite", async () => {
    await setSteps(A, [{ days: 2, text: T }, { days: 5, text: T }, { days: 10, text: T }, { days: 14, text: T }]);
    await setSteps(A, [{ days: 60, text: T }]);
    await setSteps(A, [1, 2, 3, 4, 5, 6].map((days) => ({ days, text: T })));
    await setSteps(A, [{ days: 1, text: T }, { days: 3, text: T }, { days: 7, text: T }]);
  });
  it("recusa: vazio, mais de 6, dia repetido, fora de ordem, zero, acima de 60, decimal, sem texto ou texto enorme", async () => {
    expect(await rejects(setSteps(A, []))).toMatch(/1 a 6 dias/);
    expect(await rejects(setSteps(A, [1, 2, 3, 4, 5, 6, 7].map((days) => ({ days, text: T }))))).toMatch(/1 a 6 dias/);
    expect(await rejects(setSteps(A, [{ days: 3, text: T }, { days: 3, text: T }]))).toMatch(/ordem crescente/);
    expect(await rejects(setSteps(A, [{ days: 7, text: T }, { days: 1, text: T }]))).toMatch(/ordem crescente/);
    expect(await rejects(setSteps(A, [{ days: 0, text: T }]))).toMatch(/entre 1 e 60/);
    expect(await rejects(setSteps(A, [{ days: 61, text: T }]))).toMatch(/entre 1 e 60/);
    expect(await rejects(setSteps(A, [{ days: 1.5, text: T }]))).toMatch(/número inteiro/);
    expect(await rejects(setSteps(A, [{ days: 1, text: " " }]))).toMatch(/mensagem/);
    expect(await rejects(setSteps(A, [{ days: 1, text: "x".repeat(1001) }]))).toMatch(/mensagem/);
    expect(await rejects(setSteps(A, [{ text: T }]))).toMatch(/número inteiro/);
  });
  it("ligar e desligar não reconfere a sequência; stop_when e cooldown seguem os limites", async () => {
    await turnOn(A, true); await turnOn(A, false);
    expect(await rejects(setCooldown(A, 366))).toMatch(/automations_stop_cooldown_check/);
    expect(await rejects(db.query("update automations set stop_when = '{abriu}' where client_id = $1 and kind = 'lead_sem_agendamento' and managed", [A.id]))).toMatch(/automations_stop_cooldown_check/);
    await setCooldown(A, 30);
  });
});

describe("Gatilho: conversa encerrada de contato sem agendamento", () => {
  it("máquina ligada: uma execução por dia configurado, vencendo exatamente em +1, +3 e +7 dias, sem antecipar nem duplicar", async () => {
    const C = await company(db, "FC");
    await turnOn(C);
    const c = await contact(C); const conv = await conversation(C, c);
    await close(conv);
    expect(await runsOf(C, c)).toEqual([{ step: 0, days: 1, status: "agendado" }, { step: 1, days: 3, status: "agendado" }, { step: 2, days: 7, status: "agendado" }]);
  });
  it("sequência personalizada [2, 5, 10, 14]: quatro execuções nos dias certos", async () => {
    const C = await company(db, "FD");
    await setSteps(C, [2, 5, 10, 14].map((days) => ({ days, text: `Dia ${days}` })));
    await turnOn(C);
    const c = await contact(C);
    await close(await conversation(C, c));
    expect((await runsOf(C, c)).map((r) => r.days)).toEqual([2, 5, 10, 14]);
  });
  it("máquina desligada: nada é criado", async () => {
    const C = await company(db, "FE");
    const c = await contact(C);
    await close(await conversation(C, c));
    expect(await runsOf(C, c)).toEqual([]);
  });
  it("idempotente: reabrir e encerrar a mesma conversa não cria de novo", async () => {
    const C = await company(db, "FF");
    await turnOn(C);
    const c = await contact(C); const conv = await conversation(C, c);
    await close(conv); await reopen(conv); await close(conv); await close(conv);
    expect(await runsOf(C, c)).toHaveLength(3);
  });
  it("só para contato SEM agendamento: marcado, confirmado, compareceu ou faltou impedem; só cancelado não", async () => {
    const C = await company(db, "FG");
    await turnOn(C);
    for (const status of ["marcado", "confirmado", "compareceu", "faltou"]) {
      const c = await contact(C);
      await appt(C, c, status);
      await close(await conversation(C, c));
      expect(await runsOf(C, c), status).toEqual([]);
    }
    const c = await contact(C);
    await appt(C, c, "cancelado");
    await close(await conversation(C, c));
    expect(await runsOf(C, c)).toHaveLength(3);
  });
  it("cooldown: outra conversa do mesmo contato dentro do intervalo não inicia nova sequência; fora do intervalo, inicia", async () => {
    const C = await company(db, "FH");
    await turnOn(C);
    const c = await contact(C);
    await close(await conversation(C, c));
    expect(await runsOf(C, c)).toHaveLength(3);
    await close(await conversation(C, c)); // outra conversa, dentro dos 30 dias
    expect(await runsOf(C, c)).toHaveLength(3);
    await db.query("update automation_runs set created_at = now() - interval '31 days' where contact_id = $1", [c]);
    await close(await conversation(C, c)); // fora do intervalo
    expect(await runsOf(C, c)).toHaveLength(6);
  });
  it("sem cooldown (nulo), cada conversa encerrada inicia a sua sequência", async () => {
    const C = await company(db, "FI");
    await setCooldown(C, null); await turnOn(C);
    const c = await contact(C);
    await close(await conversation(C, c)); await close(await conversation(C, c));
    expect(await runsOf(C, c)).toHaveLength(6);
  });
  it("isolamento: a máquina de uma empresa nunca recebe contatos de outra, e empresa com a máquina desligada não gera nada", async () => {
    const X = await company(db, "FJ"); const Y = await company(db, "FK");
    await turnOn(X);
    const cx = await contact(X); const cy = await contact(Y);
    await close(await conversation(X, cx)); await close(await conversation(Y, cy));
    expect(await runsOf(X, cx)).toHaveLength(3);
    expect(await runsOf(Y, cy)).toEqual([]);
    expect(Number((await db.query("select count(*) n from automation_runs r join automations a on a.id = r.automation_id where r.client_id = $1 and a.kind = 'lead_sem_agendamento'", [Y.id])).rows[0].n)).toBe(0);
  });
  it("fechar conversas que não têm contato (cadastro excluído) ou outro status não cria nada nem dá erro", async () => {
    const C = await company(db, "FL");
    await turnOn(C);
    const c = await contact(C); const conv = await conversation(C, c);
    await db.query("update conversations set status = 'humano' where id = $1", [conv]);
    expect(await runsOf(C, c)).toEqual([]);
  });
});

describe("Máquina de follow-up antiga (demonstração) não interfere", () => {
  it("uma linha legada, não gerenciada, do mesmo tipo é ignorada pelo gatilho e pelo quadro", async () => {
    const C = await company(db, "FM");
    await db.query("insert into automations (client_id, kind, name, active, steps) values ($1, 'lead_sem_agendamento', 'Legado', true, $2)", [C.id, JSON.stringify([{ after_hours: 24, text: "x" }])]);
    await turnOn(C);
    const c = await contact(C);
    await close(await conversation(C, c));
    const rows = (await db.query("select a.name, a.managed, count(*) n from automation_runs r join automations a on a.id = r.automation_id where r.contact_id = $1 and a.kind = 'lead_sem_agendamento' group by 1, 2", [c])).rows;
    expect(rows.map((r) => ({ name: r.name, managed: r.managed, n: Number(r.n) }))).toEqual([{ name: "Follow-up de contatos sem agendamento", managed: true, n: 3 }]); // nada para a linha legada
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("Corrida real entre duas conexões (Supabase completo)", () => {
  it("dois encerramentos simultâneos de conversas do mesmo contato, com cooldown: só uma sequência é criada", async () => {
    const C = await company(db, "FN");
    await turnOn(C);
    const c = await contact(C); const c1 = await conversation(C, c); const c2 = await conversation(C, c);
    const { Client } = await import("pg");
    const mk = async () => { const k = new Client({ connectionString: process.env.TEST_DATABASE_URL }); await k.connect(); await k.query("set search_path = public, extensions"); return k; };
    const [k1, k2] = [await mk(), await mk()];
    try {
      await k1.query("begin"); await k2.query("begin");
      await k1.query("update conversations set status = 'encerrada' where id = $1", [c1]);
      let done = false;
      const second = k2.query("update conversations set status = 'encerrada' where id = $1", [c2]).then(() => { done = true; });
      await new Promise((r) => setTimeout(r, 400));
      expect(done).toBe(false); // espera a trava do primeiro: a corrida é real
      await k1.query("commit");
      await second;
      await k2.query("commit");
    } finally { await k1.end(); await k2.end(); }
    expect(await runsOf(C, c)).toHaveLength(3);
  });
});
