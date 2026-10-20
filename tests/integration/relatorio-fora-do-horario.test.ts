// after_hours (relatório "fora do horário") segue horário por dia da semana e feriados; sem eles, o horário único de sempre.
// Datas de 2026-10 (fuso de Brasília): 05 seg, 06 ter, 09 sex, 10 sáb, 11 dom.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

const msg = (at: string) =>
  db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, body, created_at) values ($1, $2, $3, 'in', 'contato', 'x', $4)", [A.id, A.ids.conversation, A.ids.channel, at]);
const report = async (from: string, to: string, user = A.owner, target = A.id) =>
  (await db.as({ user }, "select public.after_hours($1, $2, $3) as o", [target, from, to])).rows[0].o as { inbound: number; latest: { at: string }[] | null };
const offAt = async (from: string, to: string) => (await report(from, to)).latest?.map((l) => l.at).sort() ?? [];
const week = (rows: [number, boolean, string, string][]) =>
  Promise.all(rows.map(([d, open, from, to]) => db.query("insert into business_hours (client_id, weekday, is_open, open_time, close_time) values ($1, $2, $3, $4, $5)", [A.id, d, open, from, to])));

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "H");
  B = await company(db, "J");
  // Parte do zero: as fixtures gravam um horário e um feriado só para provar o isolamento entre empresas.
  await db.query("delete from business_hours where client_id = $1", [A.id]);
  await db.query("delete from business_exceptions where client_id = $1", [A.id]);
  await db.query("update client_settings set booking_days = '{1,2,3,4,5}', booking_open = '09:00', booking_close = '18:00' where client_id = $1", [A.id]);
}, 60000);
afterAll(async () => db?.close());

describe("sem horários por dia: o critério de sempre (horário único de client_settings)", () => {
  it("dentro do expediente não conta; depois de fechar e em dia sem atendimento contam", async () => {
    await msg("2026-10-05 10:00-03"); // seg dentro
    await msg("2026-10-05 20:00-03"); // seg depois de fechar
    await msg("2026-10-10 10:00-03"); // sáb: fora dos dias
    expect(await offAt("2026-10-05 00:00-03", "2026-10-06 00:00-03")).toEqual(["05/10 20:00"]);
    expect((await report("2026-10-10 00:00-03", "2026-10-11 00:00-03")).inbound).toBe(1);
  });
  it("limites: abertura inclusive, fechamento exclusivo", async () => {
    await msg("2026-10-06 09:00-03"); // ter, abre agora: dentro
    await msg("2026-10-06 18:00-03"); // ter, fecha agora: fora
    expect(await offAt("2026-10-06 00:00-03", "2026-10-07 00:00-03")).toEqual(["06/10 18:00"]);
  });
});

describe("com horários por dia da semana", () => {
  beforeAll(async () => {
    await week([[1, true, "09:00", "18:00"], [2, true, "09:00", "18:00"], [3, true, "09:00", "18:00"], [4, true, "09:00", "18:00"], [5, true, "09:00", "18:00"], [6, true, "08:00", "13:00"], [0, false, "09:00", "18:00"]]);
  });
  it("sábado tem horário próprio: 10:00 dentro, 14:00 fora (no horário único o sábado inteiro era fora)", async () => {
    await msg("2026-10-10 14:00-03");
    expect(await offAt("2026-10-10 00:00-03", "2026-10-11 00:00-03")).toEqual(["10/10 14:00"]); // a de 10:00, inserida antes, agora é dentro
  });
  it("sábado abre mais cedo que a semana: 08:30 de sábado é dentro; 08:30 de segunda é fora", async () => {
    await msg("2026-10-10 08:30-03");
    await msg("2026-10-05 08:30-03");
    expect(await offAt("2026-10-10 00:00-03", "2026-10-11 00:00-03")).toEqual(["10/10 14:00"]);
    expect(await offAt("2026-10-05 00:00-03", "2026-10-06 00:00-03")).toEqual(["05/10 08:30", "05/10 20:00"]);
  });
  it("domingo fechado: tudo é fora", async () => {
    await msg("2026-10-11 10:00-03");
    expect((await report("2026-10-11 00:00-03", "2026-10-12 00:00-03")).inbound).toBe(1);
  });
  it("com horários por dia, um dia sem linha é fechado (não volta ao horário único)", async () => {
    await db.query("delete from business_hours where client_id = $1 and weekday = 3", [A.id]);
    await msg("2026-10-07 10:00-03"); // quarta, que no horário único estaria aberta
    expect((await report("2026-10-07 00:00-03", "2026-10-08 00:00-03")).inbound).toBe(1);
    await week([[3, true, "09:00", "18:00"]]);
  });
});

describe("feriados e datas especiais", () => {
  it("data fechada: 10:00 de uma sexta de funcionamento normal passa a ser fora", async () => {
    await msg("2026-10-09 10:00-03");
    expect((await report("2026-10-09 00:00-03", "2026-10-10 00:00-03")).inbound).toBe(0);
    await db.query("insert into business_exceptions (client_id, day, kind, label) values ($1, '2026-10-09', 'fechado', 'Recesso')", [A.id]);
    expect((await report("2026-10-09 00:00-03", "2026-10-10 00:00-03")).inbound).toBe(1);
  });
  it("só aquela data: o resto da semana segue o horário normal", async () => {
    expect((await report("2026-10-05 00:00-03", "2026-10-06 00:00-03")).inbound).toBe(2);
  });
  it("horário especial abre um domingo (10:00-14:00): 11:00 dentro, 15:00 fora", async () => {
    await db.query("insert into business_exceptions (client_id, day, kind, open_time, close_time) values ($1, '2026-10-11', 'horario_especial', '10:00', '14:00')", [A.id]);
    await msg("2026-10-11 11:00-03");
    await msg("2026-10-11 15:00-03");
    // Das 3 mensagens do domingo (10:00, 11:00, 15:00), só a de 11:00 e a de 10:00 estão dentro; a de 15:00 é fora.
    expect(await offAt("2026-10-11 00:00-03", "2026-10-12 00:00-03")).toEqual(["11/10 15:00"]);
  });
  it("horário especial encurta um dia: 16:00 de uma terça de véspera deixa de ser dentro", async () => {
    await msg("2026-10-13 16:00-03");
    expect((await report("2026-10-13 00:00-03", "2026-10-14 00:00-03")).inbound).toBe(0);
    await db.query("insert into business_exceptions (client_id, day, kind, open_time, close_time) values ($1, '2026-10-13', 'horario_especial', '09:00', '12:00')", [A.id]);
    expect((await report("2026-10-13 00:00-03", "2026-10-14 00:00-03")).inbound).toBe(1);
  });
});

describe("contrato e isolamento", () => {
  it("mesmo formato de retorno de antes", async () => {
    const r = (await db.as({ user: A.owner }, "select public.after_hours($1, '2026-10-01 00:00-03', '2026-10-31 00:00-03') as o", [A.id])).rows[0].o as Record<string, unknown>;
    expect(Object.keys(r).sort()).toEqual(["answered_ai", "answered_ai_rate", "avg_ai_s", "inbound", "latest"]);
  });
  it("o dono da empresa B não vê nada da empresa A", async () => {
    expect((await report("2026-10-01 00:00-03", "2026-10-31 00:00-03", B.owner, A.id)).inbound).toBe(0);
  });
});
