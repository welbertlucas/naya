// Fase C.2 — E-mail Marketing: remetente, templates (padrão da Naya), máquina kind 'email_marketing', execuções,
// fila de e-mail separada do agendador comum, descadastro e isolamento entre empresas. Contra um Postgres de verdade.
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
  A = await company(db, "EA");
  B = await company(db, "EB");
  managerA = await manager(A, "a");
  managerB = await manager(B, "b");
}, 60000);
afterAll(async () => db?.close());

const rejects = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as Error).message; } return ""; };
const RLS = /row-level security|violates/i;
let seq = 0;
const defaultTemplate = async (c: Company) => String((await db.query("select id from email_templates where client_id = $1 and is_default", [c.id])).rows[0].id);
const newTemplate = async (c: Company, over: Record<string, unknown> = {}, as?: { user: string }) => {
  const t = { name: `Template ${++seq}`, subject: "Assunto", body: "Corpo", ...over };
  const sql = "insert into email_templates (client_id, name, subject, body) values ($1, $2, $3, $4) returning id";
  const params = [c.id, t.name, t.subject, t.body];
  return String((await (as ? db.as(as, sql, params) : db.query(sql, params))).rows[0].id);
};
async function machine(c: Company, over: Record<string, unknown> = {}, as?: { user: string }) {
  const m = { name: `Email ${++seq}`, template: await defaultTemplate(c), schedule: { mode: "agora" }, audience: {}, active: false, ...over };
  const sql = "insert into automations (client_id, kind, name, channels, email_template_id, audience, schedule, active) values ($1, 'email_marketing', $2, '{email}', $3, $4, $5, $6) returning id";
  const params = [c.id, m.name, m.template, JSON.stringify(m.audience), JSON.stringify(m.schedule), m.active];
  return String((await (as ? db.as(as, sql, params) : db.query(sql, params))).rows[0].id);
}
const turnOn = (id: string) => db.query("update automations set active = true where id = $1", [id]);
const exec = async (c: Company, automation: string) =>
  String((await db.query("insert into email_marketing_executions (client_id, automation_id, scheduled_for) values ($1, $2, now()) returning id", [c.id, automation])).rows[0].id);
const emailRun = async (c: Company, automation: string, execution: string, over: Record<string, unknown> = {}) => {
  const r = { contact: c.ids.contact, status: "agendado", due: "now()", ...over };
  return String((await db.query(
    `insert into automation_runs (client_id, automation_id, contact_id, step, due_at, status, channel, event_key) values ($1, $2, $3, 0, ${r.due}, $4, 'email', $5) returning id`,
    [c.id, automation, r.contact, r.status, execution],
  )).rows[0].id);
};

describe("Template padrão da Naya", () => {
  it("toda empresa nasce com um (e só um), editável, ativo e com o texto original", async () => {
    for (const c of [A, B]) {
      const rows = (await db.query("select * from email_templates where client_id = $1 and is_default", [c.id])).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ name: "Padrão da Naya", active: true, archived_at: null });
      expect(String(rows[0].body)).toContain("{primeiro_nome}");
    }
    // editável pela sessão (db.as desfaz no fim, então o que vale é o "returning")
    expect((await db.as({ user: managerA }, "update email_templates set subject = 'Mudei' where client_id = $1 and is_default returning subject", [A.id])).rows[0].subject).toBe("Mudei");
  });
  it("não pode ser arquivado, desativado, apagado nem deixar de ser o padrão", async () => {
    const id = await defaultTemplate(A);
    expect(await rejects(db.query("update email_templates set active = false where id = $1", [id]))).toMatch(/check|violates/i);
    expect(await rejects(db.query("update email_templates set active = false, archived_at = now() where id = $1", [id]))).toMatch(/check|violates/i);
    expect(await rejects(db.query("update email_templates set is_default = false where id = $1", [id]))).toMatch(/padrão|marcador/i);
    expect((await db.as({ user: managerA }, "delete from email_templates where id = $1 returning id", [id])).rows).toHaveLength(0);
  });
  it("a sessão não cria 'o padrão'; a empresa apagada leva seus templates junto", async () => {
    expect(await rejects(db.as({ user: managerA }, "insert into email_templates (client_id, name, subject, body, is_default) values ($1, 'Falso', 's', 'b', true)", [A.id]))).toMatch(RLS);
    const C = await company(db, "EC");
    await db.query("delete from clients where id = $1", [C.id]);
    expect((await db.query("select 1 from email_templates where client_id = $1", [C.id])).rows).toHaveLength(0);
  });
});

describe("Templates: regras e isolamento", () => {
  it("Gerente cria e arquiva; nome único entre os não arquivados; botão exige texto + https", async () => {
    expect(await newTemplate(A, {}, { user: managerA })).toBeTruthy(); // a sessão cria
    const id = await newTemplate(A);
    expect(await rejects(newTemplate(A, { name: "padrão da naya" }))).toMatch(/unique|duplicate/i);
    expect(await rejects(db.query("update email_templates set button_label = 'Ir' where id = $1", [id]))).toMatch(/check|violates/i);
    expect(await rejects(db.query("update email_templates set button_label = 'Ir', button_url = 'http://x.com' where id = $1", [id]))).toMatch(/check|violates/i);
    await db.query("update email_templates set button_label = 'Ir', button_url = 'https://x.com' where id = $1", [id]);
    expect((await db.as({ user: managerA }, "update email_templates set active = false, archived_at = now() where id = $1 returning archived_at", [id])).rows[0].archived_at).not.toBeNull();
  });
  it("Recepção (sem 'automacoes') não lê nem escreve; a empresa B não vê nada da A", async () => {
    const id = await newTemplate(A);
    expect((await db.as({ user: A.reception }, "select id from email_templates where client_id = $1", [A.id])).rows).toHaveLength(0);
    expect(await rejects(newTemplate(A, {}, { user: A.reception }))).toMatch(RLS);
    expect((await db.as({ user: managerB }, "select id from email_templates where client_id = $1", [A.id])).rows).toHaveLength(0);
    expect((await db.as({ user: managerB }, "update email_templates set subject = 'x' where id = $1 returning id", [id])).rows).toHaveLength(0);
    expect(await rejects(newTemplate(A, {}, { user: managerB }))).toMatch(RLS);
    expect((await db.as({ user: managerA }, "select id from email_templates where client_id = $1", [A.id])).rows.length).toBeGreaterThan(1);
  });
  it("não muda a empresa de um template", async () => {
    const id = await newTemplate(A);
    expect(await rejects(db.query("update email_templates set client_id = $1 where id = $2", [B.id, id]))).toMatch(/empresa|violates/i);
  });
});

describe("Remetente por empresa", () => {
  it("Gerente salva o da própria empresa; e-mails inválidos são recusados; B não vê o da A", async () => {
    const C = await company(db, "ES");
    await db.query("delete from client_email_settings where client_id = $1", [C.id]);
    const owner = { user: C.owner };
    expect((await db.as(owner, "insert into client_email_settings (client_id, from_name, from_address) values ($1, 'Studio C', 'c@naya.com.br') returning client_id", [C.id])).rows).toHaveLength(1);
    await db.query("update client_email_settings set from_name = 'Studio A', from_address = 'contato@naya.com.br', reply_to = 'dona@studio.com.br' where client_id = $1", [A.id]);
    expect(await rejects(db.query("update client_email_settings set from_address = 'sem-arroba' where client_id = $1", [A.id]))).toMatch(/check|violates/i);
    expect(await rejects(db.query("update client_email_settings set reply_to = 'x@y' where client_id = $1", [A.id]))).toMatch(/check|violates/i);
    expect((await db.as({ user: managerB }, "select * from client_email_settings where client_id = $1", [A.id])).rows).toHaveLength(0);
    expect((await db.as({ user: A.reception }, "select * from client_email_settings where client_id = $1", [A.id])).rows).toHaveLength(0);
    expect(await rejects(db.as({ user: managerB }, "insert into client_email_settings (client_id, from_name, from_address) values ($1, 'Invasor', 'x@naya.com.br')", [C.id]))).toMatch(RLS);
    expect((await db.as({ user: managerB }, "update client_email_settings set from_name = 'Invasor' where client_id = $1 returning client_id", [A.id])).rows).toHaveLength(0);
  });
});

describe("Máquina de E-mail Marketing", () => {
  it("Gerente cria; nasce desligada; só e-mail; não aparece como máquina de sistema nem personalizada", async () => {
    const sql = "insert into automations (client_id, kind, name, channels, email_template_id, audience, schedule) values ($1, 'email_marketing', 'Da sessão', '{email}', $2, '{}', '{\"mode\":\"agora\"}') returning kind, active, managed, archived_at, next_run_at, layer, trigger_event";
    const row = (await db.as({ user: managerA }, sql, [A.id, await defaultTemplate(A)])).rows[0];
    expect(row).toMatchObject({ kind: "email_marketing", active: false, managed: false, archived_at: null, next_run_at: null, layer: null, trigger_event: null });
  });
  it("a sessão não cria ligada, de sistema, arquivada ou já com execução marcada; Recepção não cria", async () => {
    expect(await rejects(machine(A, { active: true }, { user: managerA }))).toMatch(RLS);
    const base = "insert into automations (client_id, kind, name, channels, email_template_id, audience, schedule, ";
    const tail = ") values ($1, 'email_marketing', $2, '{email}', $3, '{}', '{\"mode\":\"agora\"}', ";
    const tpl = await defaultTemplate(A);
    expect(await rejects(db.as({ user: managerA }, `${base}managed${tail}true)`, [A.id, "m1", tpl]))).toMatch(RLS);
    expect(await rejects(db.as({ user: managerA }, `${base}archived_at${tail}now())`, [A.id, "m2", tpl]))).toMatch(RLS);
    expect(await rejects(db.as({ user: managerA }, `${base}next_run_at${tail}now())`, [A.id, "m3", tpl]))).toMatch(RLS);
    expect(await rejects(machine(A, {}, { user: A.reception }))).toMatch(RLS);
  });
  it("constraints: canal só e-mail, agenda válida, intervalo 1–365, template obrigatório", async () => {
    const tpl = await defaultTemplate(A);
    const ins = (cols: string, vals: string) => db.query(`insert into automations (client_id, kind, name, ${cols}) values ($1, 'email_marketing', $2, ${vals})`, [A.id, `c${++seq}`]);
    expect(await rejects(ins("channels, email_template_id, audience, schedule", `'{email,whatsapp}', '${tpl}', '{}', '{"mode":"agora"}'`))).toMatch(/check|violates/i);
    expect(await rejects(ins("channels, audience, schedule", `'{email}', '{}', '{"mode":"agora"}'`))).toMatch(/check|violates|não encontrado/i); // sem template
    expect(await rejects(ins("channels, email_template_id, audience, schedule", `'{email}', '${tpl}', '{}', '{"mode":"nunca"}'`))).toMatch(/check|violates/i);
    expect(await rejects(ins("channels, email_template_id, audience, schedule", `'{email}', '${tpl}', '[]', '{"mode":"agora"}'`))).toMatch(/check|violates/i);
    expect(await rejects(ins("channels, email_template_id, audience, schedule, min_interval_days", `'{email}', '${tpl}', '{}', '{"mode":"agora"}', 0`))).toMatch(/check|violates/i);
    expect(await rejects(ins("channels, email_template_id, audience, schedule, min_interval_days", `'{email}', '${tpl}', '{}', '{"mode":"agora"}', 366`))).toMatch(/check|violates/i);
  });
  it("não usa o template de OUTRA empresa", async () => {
    const foreign = await defaultTemplate(B);
    expect(await rejects(machine(A, { template: foreign }))).toMatch(/não encontrado/);
    // e mesmo escondendo o gatilho, a chave estrangeira composta (empresa + template) fecha a porta
    expect(await rejects(db.query("alter table automations disable trigger automations_validate_email_marketing").then(() => machine(A, { template: foreign })).finally(() => db.query("alter table automations enable trigger automations_validate_email_marketing")))).toMatch(/foreign key|violates/i);
  });
  it("tipos antigos continuam sem as colunas novas (sistema e personalizada de chat)", async () => {
    expect(await rejects(db.query("update automations set email_template_id = $2 where client_id = $1 and kind = 'lembrete'", [A.id, await defaultTemplate(A)]))).toMatch(/check|violates/i);
    expect(await rejects(db.query("update automations set audience = '{}' where client_id = $1 and kind = 'nps'", [A.id]))).toMatch(/check|violates/i);
    expect(await rejects(db.query("update automations set next_run_at = now() where client_id = $1 and kind = 'reativacao'", [A.id]))).toMatch(/check|violates/i);
  });
  it("template desativado: não liga, não é escolhido; máquina já ligada continua (os envios é que pulam)", async () => {
    const t = await newTemplate(A);
    const m = await machine(A, { template: t });
    await turnOn(m);
    await db.query("update email_templates set active = false where id = $1", [t]); // desativar com máquina ligada é permitido
    expect((await db.query("select active from automations where id = $1", [m])).rows[0].active).toBe(true);
    await db.query("update automations set active = false where id = $1", [m]);
    expect(await rejects(turnOn(m))).toMatch(/desativado/);
    expect(await rejects(machine(A, { template: t }))).toMatch(/desativado/);
    const other = await newTemplate(A);
    const dead = await newTemplate(A);
    await db.query("update email_templates set active = false where id = $1", [dead]);
    expect(await rejects(db.query("update automations set email_template_id = $2 where id = $1", [m, dead]))).toMatch(/desativado/);
    await db.query("update automations set email_template_id = $2 where id = $1", [m, other]);
    await turnOn(m);
  });
  it("20 máquinas de e-mail ligadas por empresa; arquivada não liga; nome único; kind imutável; ninguém apaga", async () => {
    const C = await company(db, "EL");
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) { const id = await machine(C); await turnOn(id); ids.push(id); }
    const extra = await machine(C);
    expect(await rejects(turnOn(extra))).toMatch(/Limite de 20/);
    await db.query("update automations set active = false where id = $1", [ids[0]]);
    await turnOn(extra);
    // personalizadas de chat têm o limite delas (não somam)
    await db.query("insert into automations (client_id, kind, name, trigger_event, layer, channels, steps, active) values ($1, 'personalizada', 'chat', 'faltou', 'depois', '{whatsapp}', $2, true)", [C.id, JSON.stringify([{ delay_minutes: 0, text: "a" }])]);
    const arq = await machine(A);
    await db.query("update automations set archived_at = now() where id = $1", [arq]);
    expect(await rejects(turnOn(arq))).toMatch(/arquivada/);
    const name = `Único ${++seq}`;
    await machine(A, { name });
    expect(await rejects(machine(A, { name: name.toUpperCase() }))).toMatch(/unique|duplicate/i);
    expect(await machine(B, { name })).toBeTruthy();
    const m = await machine(A);
    expect(await rejects(db.query("update automations set kind = 'personalizada' where id = $1", [m]))).toMatch(/tipo/i);
    expect((await db.as({ user: managerA }, "delete from automations where id = $1 returning id", [m])).rows).toHaveLength(0);
  }, 60000);
  it("arquivar cancela só o que estava na fila e preserva o histórico", async () => {
    const m = await machine(A);
    await turnOn(m);
    const e = await exec(A, m);
    const sent = await emailRun(A, m, e, { status: "enviado" });
    const queued = await emailRun(A, m, e, { contact: (await db.query("insert into contacts (client_id, name, email) values ($1, 'Outro', 'o@x.com') returning id", [A.id])).rows[0].id });
    await db.query("update automations set active = false, archived_at = now() where id = $1", [m]);
    const rows = Object.fromEntries((await db.query("select id, status, reason from automation_runs where automation_id = $1", [m])).rows.map((r) => [r.id, r]));
    expect(rows[sent].status).toBe("enviado");
    expect(rows[queued]).toMatchObject({ status: "cancelado", reason: "Máquina arquivada." });
  });
});

describe("Execuções e fila de e-mail", () => {
  it("o mesmo contato não entra duas vezes na mesma rodada, mas entra em outra rodada", async () => {
    const m = await machine(A);
    const e1 = await exec(A, m), e2 = await exec(A, m);
    await emailRun(A, m, e1);
    expect(await rejects(emailRun(A, m, e1))).toMatch(/unique|duplicate/i);
    expect(await emailRun(A, m, e2)).toBeTruthy();
  });
  it("o agendador comum NÃO pega e-mail; a fila de e-mail só pega e-mail (e respeita o horário)", async () => {
    const C = await company(db, "EQ");
    const m = await machine(C);
    const e = await exec(C, m);
    const mail = await emailRun(C, m, e);
    const later = await emailRun(C, m, e, { contact: (await db.query("insert into contacts (client_id, name, email) values ($1, 'F', 'f@x.com') returning id", [C.id])).rows[0].id, due: "now() + interval '1 day'" });
    // um envio de chat vencido (máquina personalizada) e um de sistema vencido
    const chat = (await db.query("insert into automations (client_id, kind, name, trigger_event, layer, channels, steps) values ($1, 'personalizada', 'c', 'faltou', 'depois', '{whatsapp}', $2) returning id", [C.id, JSON.stringify([{ delay_minutes: 0, text: "a" }])])).rows[0].id;
    await db.query("insert into automation_runs (client_id, automation_id, contact_id, step, due_at, channel, event_key) values ($1, $2, $3, 0, now(), 'whatsapp', 'k')", [C.id, chat, C.ids.contact]);
    const common = (await db.query("select id, channel from claim_automation_runs(1000)")).rows;
    expect(common.filter((r) => r.channel === "email" || [mail, later].includes(String(r.id)))).toHaveLength(0); // nenhum e-mail
    expect(common.some((r) => r.channel === "whatsapp")).toBe(true); // mas o envio de chat vencido foi pego
    const claimedMail = (await db.query("select id, status, channel from claim_email_marketing_runs(1000)")).rows;
    expect(claimedMail.every((r) => r.channel === "email")).toBe(true);
    expect(claimedMail.map((r) => String(r.id))).toContain(mail);
    expect(claimedMail.map((r) => String(r.id))).not.toContain(later); // a de amanhã não vence ainda
    expect(claimedMail.find((r) => String(r.id) === mail)).toMatchObject({ status: "processando" });
    expect((await db.query("select status from automation_runs where id = $1", [later])).rows[0].status).toBe("agendado");
    // e a fila de e-mail não pega o envio de chat
    expect((await db.query("select id from claim_email_marketing_runs(1000)")).rows).toHaveLength(0);
  });
  it("sessão lê as execuções da própria empresa, mas nunca cria, altera nem apaga", async () => {
    const m = await machine(A);
    const e = await exec(A, m);
    expect((await db.as({ user: managerA }, "select id from email_marketing_executions where id = $1", [e])).rows).toHaveLength(1);
    expect((await db.as({ user: managerB }, "select id from email_marketing_executions where id = $1", [e])).rows).toHaveLength(0);
    expect((await db.as({ user: A.reception }, "select id from email_marketing_executions where id = $1", [e])).rows).toHaveLength(0);
    expect(await rejects(db.as({ user: managerA }, "insert into email_marketing_executions (client_id, automation_id, scheduled_for) values ($1, $2, now())", [A.id, m]))).toMatch(RLS);
    expect((await db.as({ user: managerA }, "update email_marketing_executions set status = 'concluida' where id = $1 returning id", [e])).rows).toHaveLength(0);
    expect((await db.as({ user: managerA }, "delete from email_marketing_executions where id = $1 returning id", [e])).rows).toHaveLength(0);
  });
  it("envio individual: a sessão lê o histórico da própria empresa (com permissão), nunca grava, e uma empresa não vincula contato de outra", async () => {
    const contactA = String((await db.query("select id from contacts where client_id = $1 limit 1", [A.id])).rows[0].id);
    const contactB = String((await db.query("select id from contacts where client_id = $1 limit 1", [B.id])).rows[0].id);
    const ins = "insert into email_individual_sends (client_id, contact_id, request_id, to_email, subject) values ($1, $2, $3, 'x@exemplo.com', 'Oi') returning id";
    const id = String((await db.query(ins, [A.id, contactA, randomUUID()])).rows[0].id);
    expect((await db.as({ user: managerA }, "select id from email_individual_sends where id = $1", [id])).rows).toHaveLength(1);
    expect((await db.as({ user: managerB }, "select id from email_individual_sends where id = $1", [id])).rows).toHaveLength(0);
    expect((await db.as({ user: A.reception }, "select id from email_individual_sends where id = $1", [id])).rows).toHaveLength(0);
    expect(await rejects(db.as({ user: managerA }, ins, [A.id, contactA, randomUUID()]))).toMatch(RLS);
    expect((await db.as({ user: managerA }, "update email_individual_sends set status = 'falhou' where id = $1 returning id", [id])).rows).toHaveLength(0);
    expect((await db.as({ user: managerA }, "delete from email_individual_sends where id = $1 returning id", [id])).rows).toHaveLength(0);
    // contato de outra empresa e pedido repetido são barrados no banco
    expect(await rejects(db.query(ins, [A.id, contactB, randomUUID()]))).toMatch(/foreign key|violates/i);
    const same = randomUUID();
    await db.query(ins, [A.id, contactA, same]);
    expect(await rejects(db.query(ins, [A.id, contactA, same]))).toMatch(/duplicate|unique/i);
    expect(await rejects(db.query("insert into email_individual_sends (client_id, contact_id, request_id, to_email, subject, status) values ($1, $2, $3, 'x@y.com', 'a', 'qualquer')", [A.id, contactA, randomUUID()]))).toMatch(/check|violates/i);
    // envio de teste não tem contato (não entra no histórico de ninguém); individual sem contato e teste com contato são barrados
    const tst = "insert into email_individual_sends (client_id, kind, contact_id, request_id, to_email, subject) values ($1, $2, $3, $4, 'dono@y.com', 'Teste')";
    await db.query(tst, [A.id, "teste", null, randomUUID()]);
    expect(await rejects(db.query(tst, [A.id, "individual", null, randomUUID()]))).toMatch(/check|violates/i);
    expect(await rejects(db.query(tst, [A.id, "teste", contactA, randomUUID()]))).toMatch(/check|violates/i);
    expect((await db.as({ user: managerB }, "select id from email_individual_sends where kind = 'teste' and client_id = $1", [A.id])).rows).toHaveLength(0);
  });
  it("o histórico de envios de e-mail da empresa A não aparece para a B", async () => {
    const m = await machine(A);
    const r = await emailRun(A, m, await exec(A, m));
    expect((await db.as({ user: managerB }, "select id from automation_runs where id = $1", [r])).rows).toHaveLength(0);
    expect((await db.as({ user: managerA }, "select id from automation_runs where id = $1", [r])).rows).toHaveLength(1);
  });
});

describe("Descadastro de e-mail marketing", () => {
  it("é uma coluna própria: não mexe no 'sair' do chat, e o 'sair' do chat não é apagado por ele", async () => {
    const id = String((await db.query("insert into contacts (client_id, name, email, opted_out_at) values ($1, 'Z', 'z@x.com', now()) returning id", [A.id])).rows[0].id);
    await db.query("update contacts set email_opted_out_at = now() where id = $1", [id]);
    const row = (await db.query("select opted_out_at, email_opted_out_at from contacts where id = $1", [id])).rows[0];
    expect(row.opted_out_at).not.toBeNull();
    expect(row.email_opted_out_at).not.toBeNull();
    const other = String((await db.query("insert into contacts (client_id, name, email) values ($1, 'Y', 'y@x.com') returning id", [A.id])).rows[0].id);
    await db.query("update contacts set email_opted_out_at = now() where id = $1", [other]);
    expect((await db.query("select opted_out_at from contacts where id = $1", [other])).rows[0].opted_out_at).toBeNull();
  });
});
