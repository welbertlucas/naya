// Canal por passo + E-mail como canal de passo (migration 20261128000001): validação no banco, uma execução por passo × canal
// DO PASSO, compatibilidade com as máquinas antigas, template só da própria empresa, prioridade da fila de e-mail e isolamento.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";
import { templateInStepsFilter } from "../../src/lib/email-marketing-rules";

let db: TestDb;
let A: Company;
let B: Company;
let managerA: string;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "CA");
  B = await company(db, "CB");
  managerA = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [managerA, `gerente-${managerA.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("select id from roles where client_id = $1 and name = 'Gerente'", [A.id])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Gerente')", [A.id, managerA, role]);
}, 60000);
afterAll(async () => db?.close());

const rejects = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as Error).message; } return ""; };
let seq = 0;
const tpl = async (c: Company) => String((await db.query("select id from email_templates where client_id = $1 and is_default", [c.id])).rows[0].id);
const step = (over: Record<string, unknown> = {}) => ({ delay_minutes: 0, text: "Oi", channels: ["whatsapp"], ...over });
async function machine(c: Company, over: Record<string, unknown> = {}) {
  const m = { name: `M ${++seq}`, trigger_event: "compareceu", channels: ["whatsapp", "email"], steps: [step()], active: false, ...over };
  return String((await db.query(
    "insert into automations (client_id, kind, name, trigger_event, layer, channels, steps, active) values ($1, 'personalizada', $2, $3, 'depois', $4, $5, $6) returning id",
    [c.id, m.name, m.trigger_event, m.channels, JSON.stringify(m.steps), m.active],
  )).rows[0].id);
}
const turnOn = (id: string) => db.query("update automations set active = true where id = $1", [id]);
const runs = async (id: string) => (await db.query("select step, channel from automation_runs where automation_id = $1 order by step, channel", [id])).rows.map((r) => `${r.step}:${r.channel}`);
const attended = async (c: Company) => {
  const id = String((await db.query("insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, now() + interval '3 days' + ($3 || ' minutes')::interval, now() + interval '3 days 1 hour' + ($3 || ' minutes')::interval) returning id", [c.id, c.ids.contact, String(++seq)])).rows[0].id);
  await db.query("update appointments set status = 'compareceu' where id = $1", [id]);
  return id;
};

describe("Canal por passo", () => {
  it("cada passo sai só pelos canais que escolheu (exemplo: WhatsApp, e-mail, WhatsApp + e-mail)", async () => {
    const t = await tpl(A);
    const email = (over: Record<string, unknown> = {}) => ({ delay_minutes: 0, channels: ["email"], email_template_id: t, ...over });
    const m = await machine(A, { steps: [
      step({ channels: ["whatsapp"] }),
      email({ delay_minutes: 60 }),
      step({ channels: ["whatsapp", "email"], delay_minutes: 120, email_template_id: t }),
    ] });
    await turnOn(m);
    await attended(A);
    expect(await runs(m)).toEqual(["0:whatsapp", "1:email", "2:email", "2:whatsapp"]);

    const m2 = await machine(A, { steps: [step({ channels: ["whatsapp"] }), step({ channels: ["whatsapp"], delay_minutes: 30 }), email({ delay_minutes: 1440 })] });
    await turnOn(m2);
    await attended(A);
    expect(await runs(m2)).toEqual(["0:whatsapp", "1:whatsapp", "2:email"]);
  });
  it("máquina antiga (passos sem canal próprio) segue saindo por todos os canais da máquina", async () => {
    const m = await machine(A, { channels: ["whatsapp"], steps: [{ delay_minutes: 0, text: "a" }, { delay_minutes: 60, text: "b" }] });
    await turnOn(m);
    await attended(A);
    expect(await runs(m)).toEqual(["0:whatsapp", "1:whatsapp"]);
  });
  it("canal do passo fora dos canais da máquina, repetido ou desconhecido é recusado", async () => {
    expect(await rejects(machine(A, { channels: ["whatsapp"], steps: [step({ channels: ["telegram"] })] }))).toMatch(/dentro dos canais da máquina/);
    expect(await rejects(machine(A, { steps: [step({ channels: ["whatsapp", "whatsapp"] })] }))).toMatch(/repetir/);
    expect(await rejects(machine(A, { steps: [step({ channels: ["sms"] })] }))).toMatch(/dentro dos canais da máquina/);
    expect(await rejects(machine(A, { steps: [step({ channels: [] })] }))).toMatch(/1 a 3 canais/);
    expect(await rejects(machine(A, { channels: ["whatsapp", "whatsapp"] }))).toMatch(/repetir/);
  });
  it("em máquina com e-mail, todo passo precisa dos seus canais (sem ambiguidade)", async () => {
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 0, text: "a" }] }))).toMatch(/cada passo precisa dos seus canais/);
  });
});

describe("E-mail num passo: template da própria empresa", () => {
  it("passo só de e-mail não precisa de texto; passo de chat sem texto é recusado", async () => {
    const t = await tpl(A);
    expect(await machine(A, { steps: [{ delay_minutes: 0, channels: ["email"], email_template_id: t }] })).toBeTruthy();
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 0, channels: ["whatsapp"] }] }))).toMatch(/texto/);
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 0, channels: ["whatsapp", "email"], email_template_id: t }] }))).toMatch(/texto/);
    expect(await rejects(machine(A, { steps: [step({ text: "x".repeat(1001) })] }))).toMatch(/texto/);
  });
  it("e-mail exige template; template em passo sem e-mail é recusado", async () => {
    const t = await tpl(A);
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 0, channels: ["email"] }] }))).toMatch(/Escolha o template/);
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 0, channels: ["email"], email_template_id: "nao-e-uuid" }] }))).toMatch(/Escolha o template/);
    expect(await rejects(machine(A, { steps: [step({ email_template_id: t })] }))).toMatch(/só vale em passo com E-mail/);
  });
  it("não usa o template de OUTRA empresa", async () => {
    const foreign = await tpl(B);
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 0, channels: ["email"], email_template_id: foreign }] }))).toMatch(/não encontrado/);
    // nem inexistente
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 0, channels: ["email"], email_template_id: randomUUID() }] }))).toMatch(/não encontrado/);
  });
  it("template desativado: não escolhe, não liga; máquina já ligada continua (o envio é que pula)", async () => {
    const t = String((await db.query("insert into email_templates (client_id, name, subject, body) values ($1, $2, 's', 'b') returning id", [A.id, `T ${++seq}`])).rows[0].id);
    const m = await machine(A, { steps: [{ delay_minutes: 0, channels: ["email"], email_template_id: t }] });
    await turnOn(m);
    await db.query("update email_templates set active = false where id = $1", [t]); // desativar com máquina ligada é permitido
    expect((await db.query("select active from automations where id = $1", [m])).rows[0].active).toBe(true);
    await db.query("update automations set active = false where id = $1", [m]);
    expect(await rejects(turnOn(m))).toMatch(/desativado/);
    expect(await rejects(machine(A, { steps: [{ delay_minutes: 0, channels: ["email"], email_template_id: t }] }))).toMatch(/desativado/);
  });
  it("a sessão (Gerente) cria máquina com e-mail na própria empresa; Recepção não; B não cria usando template da A", async () => {
    const t = await tpl(A);
    const sql = "insert into automations (client_id, kind, name, trigger_event, layer, channels, steps) values ($1, 'personalizada', $2, 'compareceu', 'depois', '{email}', $3) returning id";
    const steps = JSON.stringify([{ delay_minutes: 0, channels: ["email"], email_template_id: t }]);
    expect((await db.as({ user: managerA }, sql, [A.id, `S ${++seq}`, steps])).rows).toHaveLength(1);
    expect(await rejects(db.as({ user: A.reception }, sql, [A.id, `S ${++seq}`, steps]))).toMatch(/row-level security|violates/i);
    expect(await rejects(db.as({ user: B.owner }, sql, [B.id, `S ${++seq}`, steps]))).toMatch(/não encontrado/); // dono de B, template de A
  });
});

describe("Editar uma máquina ligada preserva execuções e histórico", () => {
  it("trocar gatilho, canais e atraso não mexe nas execuções existentes; só os próximos eventos usam a nova configuração", async () => {
    const C = await company(db, "ED");
    const t = await tpl(C);
    const m = await machine(C, { channels: ["whatsapp", "email"], steps: [step({ channels: ["whatsapp", "email"], delay_minutes: 30, email_template_id: t })] });
    await turnOn(m);
    await attended(C);
    const before = (await db.query("select id, step, channel, status, due_at, event_key from automation_runs where automation_id = $1 order by channel", [m])).rows;
    expect(before.map((r) => r.channel)).toEqual(["email", "whatsapp"]);
    // um deles já foi enviado (histórico)
    await db.query("update automation_runs set status = 'enviado', sent_at = now() where id = $1", [before[1].id]);
    const historic = (await db.query("select * from automation_runs where id = $1", [before[1].id])).rows[0];

    // edição: outro gatilho, só WhatsApp, atraso de 2 dias (o mesmo update que a tela faz)
    await db.query("update automations set trigger_event = 'faltou', channels = '{whatsapp}', steps = $2 where id = $1", [m, JSON.stringify([step({ channels: ["whatsapp"], delay_minutes: 2880 })])]);

    const after = (await db.query("select id, step, channel, status, due_at, event_key from automation_runs where automation_id = $1 order by channel", [m])).rows;
    expect(after).toHaveLength(before.length); // nada foi criado, apagado ou remarcado
    expect(after.find((r) => r.id === before[0].id)).toMatchObject({ status: "agendado", due_at: before[0].due_at }); // o da fila segue na fila (o motor reavalia na hora do envio)
    expect((await db.query("select * from automation_runs where id = $1", [before[1].id])).rows[0]).toEqual(historic); // o histórico é idêntico

    // próximo evento: segue a nova configuração (gatilho "faltou", só WhatsApp)
    await attended(C); // "compareceu" não dispara mais
    expect((await db.query("select count(*)::int as n from automation_runs where automation_id = $1", [m])).rows[0].n).toBe(before.length);
    const missed = String((await db.query("insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, now() + interval '9 days', now() + interval '9 days 1 hour') returning id", [C.id, C.ids.contact])).rows[0].id);
    await db.query("update appointments set status = 'faltou' where id = $1", [missed]);
    const novos = (await db.query("select channel, due_at > now() + interval '47 hours' as longe from automation_runs where automation_id = $1 and event_key = $2", [m, missed])).rows;
    expect(novos).toEqual([{ channel: "whatsapp", longe: true }]);
  });
});

describe("Uso do template pelos passos (filtro JSON)", () => {
  it("o filtro cs do PostgREST acha as máquinas de chat com passo de e-mail que usam o template (e só elas, da própria empresa)", async () => {
    const t = await tpl(A);
    const tOther = String((await db.query("insert into email_templates (client_id, name, subject, body) values ($1, $2, 's', 'b') returning id", [A.id, `Outro ${++seq}`])).rows[0].id);
    const mine = await machine(A, { steps: [step({ channels: ["whatsapp"] }), { delay_minutes: 60, channels: ["email"], email_template_id: t }] });
    const other = await machine(A, { steps: [{ delay_minutes: 0, channels: ["email"], email_template_id: tOther }] });
    const noEmail = await machine(A, { channels: ["whatsapp"], steps: [step()] });
    const found = (id: string, client: Company) => db.query("select id from automations where client_id = $1 and kind = 'personalizada' and steps @> $2::jsonb", [client.id, templateInStepsFilter(id)]);
    const ids = (await found(t, A)).rows.map((r) => String(r.id));
    expect(ids).toContain(mine);
    expect(ids).not.toContain(other);
    expect(ids).not.toContain(noEmail);
    expect((await found(t, B)).rows).toHaveLength(0); // outra empresa não vê
  });
});

describe("Fila de e-mail: o que nasce de evento vem antes do E-mail Marketing", () => {
  it("e-mail de máquina de evento é reivindicado antes de e-mail de marketing que venceu antes; o agendador comum não pega nenhum", async () => {
    const C = await company(db, "CP");
    const t = await tpl(C);
    // E-mail Marketing com uma execução vencida há 1 hora
    const mk = String((await db.query("insert into automations (client_id, kind, name, channels, email_template_id, audience, schedule) values ($1, 'email_marketing', 'mk', '{email}', $2, '{}', '{\"mode\":\"agora\"}') returning id", [C.id, t])).rows[0].id);
    const exec = String((await db.query("insert into email_marketing_executions (client_id, automation_id, scheduled_for) values ($1, $2, now()) returning id", [C.id, mk])).rows[0].id);
    const mkRun = String((await db.query("insert into automation_runs (client_id, automation_id, contact_id, step, due_at, channel, event_key) values ($1, $2, $3, 0, now() - interval '1 hour', 'email', $4) returning id", [C.id, mk, C.ids.contact, exec])).rows[0].id);
    // Máquina de evento com e-mail, vencida agora
    const ev = await machine(C, { channels: ["email"], steps: [{ delay_minutes: 0, channels: ["email"], email_template_id: t }] });
    await turnOn(ev);
    await attended(C);
    const evRun = String((await db.query("select id from automation_runs where automation_id = $1", [ev])).rows[0].id);

    const common = (await db.query("select id from claim_automation_runs(1000)")).rows.map((r) => String(r.id));
    expect(common).not.toContain(mkRun);
    expect(common).not.toContain(evRun);
    const first = (await db.query("select id from claim_email_marketing_runs(1)")).rows.map((r) => String(r.id));
    expect(first).toEqual([evRun]); // o de evento sai primeiro, mesmo vencido depois
    const second = (await db.query("select id from claim_email_marketing_runs(1)")).rows.map((r) => String(r.id));
    expect(second).toEqual([mkRun]);
  });
  it("execução de e-mail de uma empresa nunca aparece para a outra", async () => {
    const t = await tpl(A);
    const m = await machine(A, { channels: ["email"], steps: [{ delay_minutes: 0, channels: ["email"], email_template_id: t }] });
    await turnOn(m);
    await attended(A);
    const mine = (await db.as({ user: managerA }, "select id from automation_runs where automation_id = $1", [m])).rows;
    expect(mine.length).toBeGreaterThan(0);
    expect((await db.as({ user: B.owner }, "select id from automation_runs where automation_id = $1", [m])).rows).toHaveLength(0);
  });
});
