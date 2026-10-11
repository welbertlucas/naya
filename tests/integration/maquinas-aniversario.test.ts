// F40 (parte 2): gatilho 'aniversario' das máquinas personalizadas e a rotina diária custom_machines_birthdays(p_now).
// Contra um Postgres de verdade. A corrida real entre duas conexões só roda no Supabase completo (TEST_DATABASE_URL).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "AA");
  B = await company(db, "AB");
  await db.query("update clients set timezone = 'America/Sao_Paulo' where id = $1", [A.id]);
  await db.query("update clients set timezone = 'Asia/Tokyo' where id = $1", [B.id]);
}, 60000);
afterAll(async () => db?.close());

let seq = 0;
const STEPS = [{ delay_minutes: 0, text: "Feliz aniversário, {primeiro_nome}!" }, { delay_minutes: 1440, text: "Passou bem?" }];
const PER_EVENT = STEPS.length; // 2 passos × 1 canal
async function machine(c: Company, over: { active?: boolean; archived?: boolean; cooldown?: number | null } = {}) {
  const id = String((await db.query(
    "insert into automations (client_id, kind, name, trigger_event, layer, channels, steps, active, cooldown_days) values ($1, 'personalizada', $2, 'aniversario', 'depois', '{whatsapp}', $3, $4, $5) returning id",
    [c.id, `Parabéns ${++seq}`, JSON.stringify(STEPS), over.active ?? true, over.cooldown ?? null],
  )).rows[0].id);
  if (over.archived) await db.query("update automations set active = false, archived_at = now() where id = $1", [id]);
  return id;
}
const contact = async (c: Company, birthday: string | null, extra = "") =>
  String((await db.query(`insert into contacts (client_id, name, birthday${extra ? ", merged_into" : ""}) values ($1, 'Aniversariante', $2${extra ? ", $3" : ""}) returning id`, extra ? [c.id, birthday, extra] : [c.id, birthday])).rows[0].id);
const birthdays = (at: string) => db.query("select custom_machines_birthdays($1::timestamptz) as n", [at]);
const runs = async (automation: string, contactId?: string) =>
  Number((await db.query("select count(*) n from automation_runs where automation_id = $1 and ($2::uuid is null or contact_id = $2)", [automation, contactId ?? null])).rows[0].n);
const keys = async (automation: string) => (await db.query("select distinct event_key from automation_runs where automation_id = $1 order by 1", [automation])).rows.map((r) => r.event_key);
const rejects = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as Error).message; } return ""; };

describe("Gatilho aniversario: constraint e criação", () => {
  it("é aceito em máquina personalizada; a máquina criada pela sessão nasce desligada e não dispara nada", async () => {
    const off = await machine(A, { active: false });
    const c = await contact(A, "1990-05-10");
    await birthdays("2026-05-10 12:00-03");
    expect(await runs(off, c)).toBe(0);
    expect((await db.query("select trigger_event, active, managed from automations where id = $1", [off])).rows[0]).toEqual({ trigger_event: "aniversario", active: false, managed: false });
  });
  it("gatilho desconhecido continua recusado pela constraint", async () => {
    expect(await rejects(db.query("insert into automations (client_id, kind, name, trigger_event, layer, channels, steps) values ($1, 'personalizada', 'x', 'natal', 'depois', '{whatsapp}', $2)", [A.id, JSON.stringify(STEPS)]))).toMatch(/automations_personalizada_check/);
  });
});

describe("custom_machines_birthdays", () => {
  it("cria uma execução por passo e canal para quem faz aniversário hoje; quem não faz e quem não tem data ficam de fora", async () => {
    const A1 = await company(db, "AC");
    const m = await machine(A1);
    const hoje = await contact(A1, "1990-05-10"); const amanha = await contact(A1, "1990-05-11"); const semData = await contact(A1, null);
    await birthdays("2026-05-10 12:00-03");
    expect(await runs(m, hoje)).toBe(PER_EVENT);
    expect(await runs(m, amanha)).toBe(0);
    expect(await runs(m, semData)).toBe(0);
    expect(await keys(m)).toEqual(["aniversario:2026"]);
    const row = (await db.query("select status, channel, appointment_id, conversation_id from automation_runs where automation_id = $1 and step = 0", [m])).rows[0];
    expect(row).toEqual({ status: "agendado", channel: "whatsapp", appointment_id: null, conversation_id: null });
  });
  it("idempotente: rodar várias vezes no mesmo dia não duplica; no ano seguinte cria de novo (uma vez por ano)", async () => {
    const C = await company(db, "AD");
    const m = await machine(C); const c = await contact(C, "1985-08-20");
    for (let i = 0; i < 3; i++) await birthdays(`2026-08-20 ${String(8 + i).padStart(2, "0")}:00-03`);
    expect(await runs(m, c)).toBe(PER_EVENT);
    await birthdays("2027-08-20 09:00-03");
    expect(await runs(m, c)).toBe(PER_EVENT * 2);
    expect(await keys(m)).toEqual(["aniversario:2026", "aniversario:2027"]);
  });
  it("nova tentativa no dia: máquina ligada no meio do dia passa a valer na rodada seguinte", async () => {
    const C = await company(db, "AE");
    const m = await machine(C, { active: false }); const c = await contact(C, "1990-03-15");
    await birthdays("2026-03-15 08:00-03");
    expect(await runs(m, c)).toBe(0);
    await db.query("update automations set active = true where id = $1", [m]);
    await birthdays("2026-03-15 09:00-03");
    expect(await runs(m, c)).toBe(PER_EVENT);
  });
  it("29/02 segue a visão contact_crm: em fevereiro o dia é limitado a 28, em ano comum e em ano bissexto", async () => {
    const C = await company(db, "AF");
    const m = await machine(C); const c = await contact(C, "2000-02-29");
    await birthdays("2027-02-28 10:00-03"); // ano não bissexto: 28/02
    expect(await runs(m, c)).toBe(PER_EVENT);
    await birthdays("2027-03-01 10:00-03"); // não dispara em 01/03
    expect(await runs(m, c)).toBe(PER_EVENT);
    await birthdays("2028-02-29 10:00-03"); // bissexto: 29/02 também não (a visão trata como 28/02)
    expect(await runs(m, c)).toBe(PER_EVENT);
    await birthdays("2028-02-28 10:00-03");
    expect(await runs(m, c)).toBe(PER_EVENT * 2);
    expect(await keys(m)).toEqual(["aniversario:2027", "aniversario:2028"]);
  });
  it("a regra do 29/02 é a mesma da visão contact_crm.days_to_birthday: a visão também conta 29/02 como 28/02", async () => {
    const C = await company(db, "AO");
    const c = await contact(C, "2000-02-29");
    const view = (await db.query("select days_to_birthday as d from contact_crm where id = $1", [c])).rows[0].d;
    const expected = (await db.query(`select (make_date(extract(year from now() at time zone 'America/Sao_Paulo')::int + case when '0228' < to_char(now() at time zone 'America/Sao_Paulo', 'MMDD') then 1 else 0 end, 2, 28)
      - (now() at time zone 'America/Sao_Paulo')::date) as d`)).rows[0].d;
    expect(Number(view)).toBe(Number(expected)); // dias até 28/02: nunca até 29/02
  });
  it("fuso da empresa e virada de data: o mesmo instante é dias diferentes em cada empresa", async () => {
    const SP = await company(db, "AG"); const TK = await company(db, "AH");
    await db.query("update clients set timezone = 'America/Sao_Paulo' where id = $1", [SP.id]);
    await db.query("update clients set timezone = 'Asia/Tokyo' where id = $1", [TK.id]);
    const mSP = await machine(SP); const mTK = await machine(TK);
    const sp10 = await contact(SP, "1990-05-10"); const sp11 = await contact(SP, "1990-05-11");
    const tk10 = await contact(TK, "1990-05-10"); const tk11 = await contact(TK, "1990-05-11");
    // 2026-05-10 20:00Z = 10/05 17:00 em São Paulo e 11/05 05:00 em Tóquio
    await birthdays("2026-05-10T20:00:00Z");
    expect([await runs(mSP, sp10), await runs(mSP, sp11)]).toEqual([PER_EVENT, 0]);
    expect([await runs(mTK, tk10), await runs(mTK, tk11)]).toEqual([0, PER_EVENT]);
    // 2026-05-11 03:30Z = 11/05 00:30 em São Paulo (virou o dia) e 11/05 12:30 em Tóquio
    await birthdays("2026-05-11T03:30:00Z");
    expect(await runs(mSP, sp11)).toBe(PER_EVENT);
    expect(await runs(mSP, sp10)).toBe(PER_EVENT); // continua só a de antes
  });
  it("isolamento entre empresas: a máquina de uma empresa não recebe contatos da outra, e empresa sem máquina ligada não gera nada", async () => {
    const X = await company(db, "AI"); const Y = await company(db, "AJ");
    const mX = await machine(X);
    const cX = await contact(X, "1990-07-07"); const cY = await contact(Y, "1990-07-07"); // Y não tem máquina
    await birthdays("2026-07-07 12:00-03");
    expect(await runs(mX, cX)).toBe(PER_EVENT);
    expect(await runs(mX, cY)).toBe(0);
    expect(Number((await db.query("select count(*) n from automation_runs where client_id = $1 and event_key like 'aniversario:%'", [Y.id])).rows[0].n)).toBe(0);
  });
  it("máquina desligada ou arquivada não gera nada", async () => {
    const C = await company(db, "AK");
    const off = await machine(C, { active: false }); const arch = await machine(C, { archived: true }); const c = await contact(C, "1990-09-09");
    await birthdays("2026-09-09 12:00-03");
    expect([await runs(off, c), await runs(arch, c)]).toEqual([0, 0]);
  });
  it("cadastros arquivados por mesclagem ficam de fora", async () => {
    const C = await company(db, "AL");
    const m = await machine(C);
    const keep = await contact(C, "1990-11-11");
    const dup = await contact(C, "1990-11-11", keep);
    await birthdays("2026-11-11 12:00-03");
    expect([await runs(m, keep), await runs(m, dup)]).toEqual([PER_EVENT, 0]);
  });
  it("compatível com o cooldown: execução recente da mesma máquina (outro evento) impede a nova", async () => {
    const C = await company(db, "AM");
    const m = await machine(C, { cooldown: 30 }); const c = await contact(C, "1990-10-10");
    await birthdays("2025-10-10 12:00-03"); // cria 'aniversario:2025' agora (created_at = now())
    expect(await runs(m, c)).toBe(PER_EVENT);
    await birthdays("2026-10-10 12:00-03"); // outro evento, dentro do cooldown de 30 dias: nada novo
    expect(await runs(m, c)).toBe(PER_EVENT);
    expect(await keys(m)).toEqual(["aniversario:2025"]);
  });
  it("só o servidor executa: a sessão (authenticated) e o visitante (anon) não podem chamar", async () => {
    const r = await db.query("select has_function_privilege('authenticated', 'public.custom_machines_birthdays(timestamptz)', 'execute') as u, has_function_privilege('anon', 'public.custom_machines_birthdays(timestamptz)', 'execute') as a");
    expect(r.rows[0]).toEqual({ u: false, a: false });
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("Supabase completo: agendamento e corrida real", () => {
  it("o job maquinas-aniversarios está no pg_cron (de hora em hora, minuto 5, SQL puro)", async () => {
    const r = await db.query("select schedule, command from cron.job where jobname = 'maquinas-aniversarios'");
    expect(r.rows[0]).toMatchObject({ schedule: "5 * * * *" });
    expect(String(r.rows[0].command)).toContain("custom_machines_birthdays");
  });
  it("duas rodadas simultâneas no mesmo dia: nenhuma duplicidade", async () => {
    const C = await company(db, "AN");
    const m = await machine(C); const c = await contact(C, "1990-12-12");
    const { Client } = await import("pg");
    const mk = async () => { const k = new Client({ connectionString: process.env.TEST_DATABASE_URL }); await k.connect(); await k.query("set search_path = public, extensions"); return k; };
    const [k1, k2] = [await mk(), await mk()];
    try {
      await Promise.all([k1, k2].map((k) => k.query("select custom_machines_birthdays('2026-12-12 10:00-03'::timestamptz)")));
    } finally { await k1.end(); await k2.end(); }
    expect(await runs(m, c)).toBe(PER_EVENT);
  });
});
