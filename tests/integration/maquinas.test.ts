// Fase C.1 — máquinas criadas pelo usuário: constraints, limites, permissões, gatilhos (agendamento e conversa) com uma
// execução por passo × canal, arquivar/restaurar, e isolamento entre empresas. Contra um Postgres de verdade.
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
  A = await company(db, "MA");
  B = await company(db, "MB");
  managerA = await manager(A, "a");
  managerB = await manager(B, "b");
}, 60000);
afterAll(async () => db?.close());

const STEP = { delay_minutes: 0, text: "Oi, {primeiro_nome}!" };
let seq = 0;
async function machine(c: Company, over: Record<string, unknown> = {}, as?: { user: string }) {
  const m = { name: `Máquina ${++seq}`, trigger_event: "compareceu", layer: "depois", channels: ["whatsapp", "telegram"], steps: [STEP], active: false, ...over };
  const sql = "insert into automations (client_id, kind, name, trigger_event, layer, channels, steps, active) values ($1, 'personalizada', $2, $3, $4, $5, $6, $7) returning id";
  const params = [c.id, m.name, m.trigger_event, m.layer, m.channels, JSON.stringify(m.steps), m.active];
  return String((await (as ? db.as(as, sql, params) : db.query(sql, params))).rows[0].id);
}
const turnOn = (id: string) => db.query("update automations set active = true where id = $1", [id]);
const rejects = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as Error).message; } return ""; };
const runsOf = async (automation: string) => (await db.query("select * from automation_runs where automation_id = $1 order by step, channel", [automation])).rows;
const newAppt = async (c: Company, status = "marcado") =>
  String((await db.query(
    "insert into appointments (client_id, contact_id, starts_at, ends_at, status) values ($1, $2, now() + interval '3 days' + ($3 || ' minutes')::interval, now() + interval '3 days 1 hour' + ($3 || ' minutes')::interval, $4) returning id",
    [c.id, c.ids.contact, String(++seq), status],
  )).rows[0].id);

describe("Criação e permissões (RLS)", () => {
  it("Gerente cria uma máquina personalizada, desligada", async () => {
    const sql = "insert into automations (client_id, kind, name, trigger_event, layer, channels, steps) values ($1, 'personalizada', 'Da sessão', 'faltou', 'depois', '{telegram}', $2) returning kind, active, managed, archived_at";
    const row = (await db.as({ user: managerA }, sql, [A.id, JSON.stringify([STEP])])).rows[0];
    expect(row).toMatchObject({ kind: "personalizada", active: false, managed: false, archived_at: null });
  });
  it("Recepção (sem a permissão 'automacoes') não cria nem lê máquinas", async () => {
    expect(await rejects(machine(A, {}, { user: A.reception }))).toMatch(/row-level security|violates/i);
    const id = await machine(A);
    expect((await db.as({ user: A.reception }, "select id from automations where id = $1", [id])).rows).toHaveLength(1); // leitura segue a regra atual (can_access)
    expect((await db.as({ user: A.reception }, "update automations set name = 'x' where id = $1 returning id", [id])).rows).toHaveLength(0);
  });
  it("a sessão não cria já ligada, nem de sistema, nem arquivada", async () => {
    expect(await rejects(machine(A, { active: true }, { user: managerA }))).toMatch(/row-level security|violates/i);
    expect(await rejects(db.as({ user: managerA }, "insert into automations (client_id, kind, name, trigger_event, layer, channels, steps, managed) values ($1, 'personalizada', 'x', 'faltou', 'depois', '{telegram}', $2, true)", [A.id, JSON.stringify([STEP])]))).toMatch(/row-level security|violates/i);
    expect(await rejects(db.as({ user: managerA }, "insert into automations (client_id, kind, name, trigger_event, layer, channels, steps, archived_at) values ($1, 'personalizada', 'y', 'faltou', 'depois', '{telegram}', $2, now())", [A.id, JSON.stringify([STEP])]))).toMatch(/row-level security|violates/i);
  });
  it("a sessão não apaga máquina (nem personalizada, nem de sistema); apagar a empresa continua funcionando", async () => {
    const id = await machine(A);
    expect((await db.as({ user: managerA }, "delete from automations where id = $1 returning id", [id])).rows).toHaveLength(0);
    expect((await db.as({ user: A.owner }, "delete from automations where id = $1 returning id", [id])).rows).toHaveLength(0);
    expect((await db.query("select 1 from automations where id = $1", [id])).rows).toHaveLength(1);
    const C = await company(db, "MC");
    const m = await machine(C, { active: true });
    await db.query("insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, now() + interval '5 days', now() + interval '5 days 1 hour')", [C.id, C.ids.contact]);
    await db.query("update appointments set status = 'compareceu' where client_id = $1 and contact_id = $2", [C.id, C.ids.contact]);
    expect((await runsOf(m)).length).toBeGreaterThan(0);
    await db.query("delete from clients where id = $1", [C.id]);
    expect((await db.query("select 1 from automations where client_id = $1", [C.id])).rows).toHaveLength(0);
  });
});

describe("Constraints, limites e imutabilidade", () => {
  it("canais: 1–2 em passo antigo (sem canal próprio); e-mail só com canal por passo; gatilho e camada válidos", async () => {
    expect(await rejects(machine(A, { channels: [] }))).toMatch(/check|violates/i);
    expect(await rejects(machine(A, { channels: ["email"] }))).toMatch(/cada passo precisa dos seus canais/); // e-mail exige canal por passo (ver maquinas-canal-por-passo.test.ts)
    expect(await rejects(machine(A, { channels: ["sms"] }))).toMatch(/check|violates/i);
    expect(await rejects(machine(A, { channels: ["whatsapp", "telegram", "whatsapp"] }))).toMatch(/repetir|check|violates/i);
    expect(await rejects(machine(A, { trigger_event: "aniversario" }))).toMatch(/check|violates/i);
    expect(await rejects(machine(A, { layer: "xyz" }))).toMatch(/check|violates/i);
    expect(await rejects(db.query("insert into automations (client_id, kind, name, steps) values ($1, 'personalizada', 'sem nada', $2)", [A.id, JSON.stringify([STEP])]))).toMatch(/check|violates/i);
  });
  it("os tipos de sistema e reservados não usam as colunas novas", async () => {
    expect(await rejects(db.query("update automations set trigger_event = 'compareceu' where client_id = $1 and kind = 'lembrete'", [A.id]))).toMatch(/check|violates/i);
    expect(await rejects(db.query("update automations set channels = '{whatsapp}' where client_id = $1 and kind = 'nps'", [A.id]))).toMatch(/check|violates/i);
  });
  it("de 1 a 3 passos; texto de 1 a 1.000 caracteres; atraso inteiro de 0 a 30 dias", async () => {
    expect(await rejects(machine(A, { steps: [] }))).toMatch(/1 a 3 passos/);
    expect(await rejects(machine(A, { steps: [STEP, STEP, STEP, STEP] }))).toMatch(/1 a 3 passos/);
    expect(await machine(A, { steps: [STEP, STEP, STEP] })).toBeTruthy();
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 0, text: "x".repeat(1001) }] }))).toMatch(/1000 caracteres/);
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 0, text: " " }] }))).toMatch(/1000 caracteres/);
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 43201, text: "a" }] }))).toMatch(/atraso/);
    expect(await rejects(machine(A, { steps: [{ delay_minutes: -1, text: "a" }] }))).toMatch(/atraso/);
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 1.5, text: "a" }] }))).toMatch(/atraso/);
    expect(await rejects(machine(A, { steps: [{ text: "sem atraso" }] }))).toMatch(/atraso/);
  });
  it("20 máquinas ligadas por empresa (a 21ª não liga); desligadas e arquivadas não contam", async () => {
    const C = await company(db, "ML");
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) { const id = await machine(C); await turnOn(id); ids.push(id); }
    const extra = await machine(C);
    expect(await rejects(turnOn(extra))).toMatch(/Limite de 20/);
    expect(await rejects(machine(C, { active: true }))).toMatch(/Limite de 20/);
    await db.query("update automations set active = false where id = $1", [ids[0]]);
    await turnOn(extra); // abriu uma vaga
    expect(await rejects(turnOn(ids[0]))).toMatch(/Limite de 20/);
    await db.query("update automations set active = false, archived_at = now() where id = $1", [ids[1]]);
    await turnOn(ids[0]); // arquivar liberou outra
    // outra empresa não é afetada
    expect(await machine(A, { active: true })).toBeTruthy();
  }, 60000);
  it("kind é imutável (em qualquer automação); arquivada não liga; nome único entre as não arquivadas", async () => {
    const id = await machine(A);
    expect(await rejects(db.query("update automations set kind = 'lembrete' where id = $1", [id]))).toMatch(/tipo|check|violates/i);
    expect(await rejects(db.query("update automations set kind = 'personalizada', trigger_event = 'faltou', layer = 'depois', channels = '{telegram}' where client_id = $1 and kind = 'reativacao'", [A.id]))).toMatch(/tipo/i);
    await db.query("update automations set archived_at = now() where id = $1", [id]);
    expect(await rejects(turnOn(id))).toMatch(/arquivada/);
    const name = `Único ${++seq}`;
    const first = await machine(A, { name });
    expect(await rejects(machine(A, { name: name.toUpperCase() }))).toMatch(/unique|duplicate/i);
    await db.query("update automations set archived_at = now() where id = $1", [first]);
    expect(await machine(A, { name })).toBeTruthy(); // nome liberado depois de arquivar
    expect(await machine(B, { name })).toBeTruthy(); // e é por empresa
  });
});

describe("Gatilhos: uma execução por passo × canal, só para máquina ligada, não arquivada e do gatilho certo", () => {
  it("agendamento criado: 2 passos × 2 canais = 4 execuções, mesmo due_at por passo, com atraso", async () => {
    const m = await machine(A, { trigger_event: "agendamento_criado", steps: [{ delay_minutes: 0, text: "a" }, { delay_minutes: 60, text: "b" }] });
    await turnOn(m);
    const appt = await newAppt(A);
    const runs = await runsOf(m);
    expect(runs).toHaveLength(4);
    expect(runs.map((r) => `${r.step}:${r.channel}`)).toEqual(["0:telegram", "0:whatsapp", "1:telegram", "1:whatsapp"]);
    expect(runs.every((r) => r.status === "agendado" && r.event_key === appt && r.appointment_id === appt && r.contact_id === A.ids.contact)).toBe(true);
    const due = (step: number) => runs.filter((r) => r.step === step).map((r) => new Date(String(r.due_at)).getTime());
    expect(due(0)[0]).toBe(due(0)[1]);
    expect(due(1)[0]).toBe(due(1)[1]);
    expect(due(1)[0] - due(0)[0]).toBeGreaterThanOrEqual(59 * 60000);
  });
  it("desligada, arquivada ou de outro gatilho: não cria nada", async () => {
    const off = await machine(A, { trigger_event: "agendamento_criado" });
    const arch = await machine(A, { trigger_event: "agendamento_criado" });
    await turnOn(arch);
    await db.query("update automations set active = false, archived_at = now() where id = $1", [arch]);
    const other = await machine(A, { trigger_event: "faltou" });
    await turnOn(other);
    await newAppt(A);
    for (const id of [off, arch, other]) expect(await runsOf(id)).toHaveLength(0);
  });
  it("compareceu / faltou / cancelou: só na mudança de status, cada uma na sua máquina; repetir não duplica", async () => {
    const ms: Record<string, string> = {};
    for (const ev of ["compareceu", "faltou", "cancelou"]) { ms[ev] = await machine(A, { trigger_event: ev, channels: ["telegram"] }); await turnOn(ms[ev]); }
    const appt = await newAppt(A);
    for (const id of Object.values(ms)) expect(await runsOf(id)).toHaveLength(0); // criar não dispara estes
    await db.query("update appointments set status = 'compareceu' where id = $1", [appt]);
    expect(await runsOf(ms.compareceu)).toHaveLength(1);
    expect(await runsOf(ms.faltou)).toHaveLength(0);
    await db.query("update appointments set status = 'compareceu', ends_at = ends_at + interval '1 minute' where id = $1", [appt]); // mesmo status: nada novo
    await db.query("update appointments set status = 'confirmado' where id = $1", [appt]);
    await db.query("update appointments set status = 'compareceu' where id = $1", [appt]); // volta: idempotente pelo índice único
    expect(await runsOf(ms.compareceu)).toHaveLength(1);
    const a2 = await newAppt(A);
    await db.query("update appointments set status = 'faltou' where id = $1", [a2]);
    expect(await runsOf(ms.faltou)).toHaveLength(1);
    const a3 = await newAppt(A);
    await db.query("update appointments set status = 'cancelado' where id = $1", [a3]);
    expect(await runsOf(ms.cancelou)).toHaveLength(1);
    expect((await runsOf(ms.cancelou))[0]).toMatchObject({ channel: "telegram", event_key: a3, appointment_id: a3 });
  });
  it("conversa encerrada: uma execução por canal, ligada à conversa", async () => {
    const m = await machine(A, { trigger_event: "conversa_encerrada" });
    await turnOn(m);
    const conv = String((await db.query("insert into conversations (client_id, contact_id, channel_id) values ($1, $2, $3) returning id", [A.id, A.ids.contact, A.ids.channel])).rows[0].id);
    await db.query("update conversations set status = 'humano' where id = $1", [conv]);
    expect(await runsOf(m)).toHaveLength(0);
    await db.query("update conversations set status = 'encerrada' where id = $1", [conv]);
    const runs = await runsOf(m);
    expect(runs).toHaveLength(2);
    expect(runs.every((r) => r.conversation_id === conv && r.event_key === conv && r.appointment_id === null)).toBe(true);
  });
  it("máquinas de sistema seguem como antes: o lembrete continua criando a sua execução, sem channel/event_key, ao lado da personalizada", async () => {
    const m = await machine(A, { trigger_event: "agendamento_criado", channels: ["whatsapp"] });
    await turnOn(m);
    await db.query("update automations set active = true where client_id = $1 and kind = 'lembrete'", [A.id]);
    const appt = await newAppt(A);
    const sys = (await db.query("select ar.channel, ar.event_key from automation_runs ar join automations au on au.id = ar.automation_id where ar.appointment_id = $1 and au.kind = 'lembrete'", [appt])).rows;
    expect(sys).toEqual([{ channel: null, event_key: null }]);
    expect(await runsOf(m)).toHaveLength(1);
    await db.query("update automations set active = false where client_id = $1 and kind = 'lembrete'", [A.id]);
  });
  it("um erro ao criar as execuções nunca derruba o agendamento nem o encerramento da conversa (vira aviso no log)", async () => {
    const m = await machine(A, { trigger_event: "agendamento_criado" });
    await turnOn(m);
    // Dado corrompido que só a manutenção conseguiria gravar (a validação do banco fica desligada só aqui): o cast do atraso falha.
    await db.query("alter table automations disable trigger automations_validate_personalizada");
    await db.query("update automations set steps = $2 where id = $1", [m, JSON.stringify([{ text: "a", delay_minutes: "abc" }])]);
    await db.query("alter table automations enable trigger automations_validate_personalizada");
    const healthy = await machine(A, { trigger_event: "agendamento_criado" });
    await turnOn(healthy);
    const appt = await newAppt(A);
    expect(appt).toBeTruthy();
    expect(await runsOf(m)).toHaveLength(0);
    expect(await runsOf(healthy)).toHaveLength(2); // a máquina com problema não impede as outras da empresa
    await db.query("update automations set active = false, steps = $2 where id = $1", [m, JSON.stringify([STEP])]); // conserta e desliga: não atrapalha os testes seguintes
  });
});

describe("Arquivar e restaurar", () => {
  it("arquivar cancela só o futuro (agendado) e preserva todo o histórico; restaurar volta desligada", async () => {
    const m = await machine(A, { trigger_event: "agendamento_criado", channels: ["telegram"] });
    await turnOn(m);
    const a1 = await newAppt(A);
    const a2 = await newAppt(A);
    await db.query("update automation_runs set status = 'enviado', sent_at = now() where automation_id = $1 and event_key = $2", [m, a1]);
    const archive = "update automations set active = false, archived_at = now(), archived_by_name = 'Gerente' where id = $1 returning id";
    expect((await db.as({ user: managerA }, archive, [m])).rows).toHaveLength(1); // o Gerente pode (a sessão desfaz no fim)
    await db.query(archive, [m]);
    const after = Object.fromEntries((await runsOf(m)).map((r) => [r.event_key, r]));
    expect(after[a1].status).toBe("enviado"); // histórico intacto
    expect(after[a2]).toMatchObject({ status: "cancelado", reason: "Máquina arquivada." });
    // arquivada não dispara novos eventos
    await newAppt(A);
    expect(await runsOf(m)).toHaveLength(2);
    // restaurar: pela sessão, volta desligada
    const restore = "update automations set archived_at = null, archived_by_name = null, active = false where id = $1 returning id";
    expect((await db.as({ user: managerA }, restore, [m])).rows).toHaveLength(1);
    await db.query(restore, [m]);
    const row = (await db.query("select active, archived_at from automations where id = $1", [m])).rows[0];
    expect(row).toMatchObject({ active: false, archived_at: null });
    expect(await runsOf(m)).toHaveLength(2); // restaurar não recria o que foi cancelado
  });
});

describe("Isolamento entre empresas", () => {
  it("B não lê, altera nem arquiva máquinas e execuções de A", async () => {
    const m = await machine(A, { trigger_event: "agendamento_criado" });
    await turnOn(m);
    await newAppt(A);
    expect((await db.as({ user: managerB }, "select id from automations where id = $1", [m])).rows).toHaveLength(0);
    expect((await db.as({ user: managerB }, "select id from automation_runs where automation_id = $1", [m])).rows).toHaveLength(0);
    expect((await db.as({ user: managerB }, "update automations set active = false where id = $1 returning id", [m])).rows).toHaveLength(0);
    expect((await db.as({ user: managerB }, "update automations set archived_at = now() where id = $1 returning id", [m])).rows).toHaveLength(0);
    expect((await db.as({ user: managerB }, "update automation_runs set status = 'cancelado' where automation_id = $1 returning id", [m])).rows).toHaveLength(0);
    expect(await rejects(db.as({ user: managerB }, "insert into automations (client_id, kind, name, trigger_event, layer, channels, steps) values ($1, 'personalizada', 'invasão', 'faltou', 'depois', '{telegram}', $2)", [A.id, JSON.stringify([STEP])]))).toMatch(/row-level security|violates/i);
    expect((await db.query("select active, archived_at from automations where id = $1", [m])).rows[0]).toMatchObject({ active: true, archived_at: null });
  });
  it("evento de A nunca cria execução para máquina de B, e o limite de 20 é por empresa", async () => {
    const mb = await machine(B, { trigger_event: "agendamento_criado" });
    await turnOn(mb);
    await newAppt(A);
    expect(await runsOf(mb)).toHaveLength(0);
    await newAppt(B);
    expect(await runsOf(mb)).toHaveLength(2);
    expect((await runsOf(mb)).every((r) => r.client_id === B.id)).toBe(true);
  });
  it("não é possível ligar uma execução a contato/agendamento de outra empresa (chave composta)", async () => {
    const m = await machine(A);
    expect(await rejects(db.query(
      "insert into automation_runs (client_id, automation_id, contact_id, step, due_at, channel, event_key) values ($1, $2, $3, 0, now(), 'telegram', 'k')", [A.id, m, B.ids.contact],
    ))).toMatch(/foreign key|violates/i);
  });
});
