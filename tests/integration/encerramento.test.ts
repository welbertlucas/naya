// Encerramento automático de conversa por inatividade: os dois triggers que mantêm a tarefa de encerramento em
// dia (messages_encerramento e conversations_encerramento), sem passar pelo motor em TypeScript (que usa o
// createAdminClient de verdade, não o PGlite). Datas fixas (não relativas a now()) sempre que o cálculo em si não
// depende do relógio real — evita a mesma classe de instabilidade já corrigida hoje em outras suítes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let seq = 0;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "AA");
  B = await company(db, "BB");
}, 60000);
afterAll(async () => db?.close());

const createConv = async (client: string, contact: string, channel: string, status = "ia") =>
  String((await db.query(
    "insert into conversations (client_id, contact_id, channel_id, status) values ($1, $2, $3, $4) returning id",
    [client, contact, channel, status],
  )).rows[0].id);

const sendIn = async (client: string, conv: string, channel: string, createdAt: string) =>
  db.query(
    "insert into messages (client_id, conversation_id, channel_id, direction, author, body, external_id, created_at) values ($1, $2, $3, 'in', 'contato', 'oi', $4, $5)",
    [client, conv, channel, `enc-${++seq}`, createdAt],
  );

const sendOut = async (client: string, conv: string, channel: string) =>
  db.query(
    "insert into messages (client_id, conversation_id, channel_id, direction, author, body, external_id) values ($1, $2, $3, 'out', 'ia', 'oi', $4)",
    [client, conv, channel, `enc-${++seq}`],
  );

const taskFor = async (client: string, conv: string, step: number) =>
  (await db.query(
    `select ar.id, ar.status, ar.due_at from automation_runs ar join automations au on au.id = ar.automation_id
     where ar.client_id = $1 and ar.conversation_id = $2 and ar.step = $3 and au.kind = 'encerramento'`,
    [client, conv, step],
  )).rows;

describe("Automação de sistema 'Encerramento por inatividade'", () => {
  it("toda empresa já nasce com ela, desligada por padrão, com o texto do aviso em steps", async () => {
    const rows = await db.query("select active, steps from automations where client_id = $1 and kind = 'encerramento'", [A.id]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].active).toBe(false);
    expect(rows.rows[0].steps).toHaveLength(1);
    expect((rows.rows[0].steps as { text: string }[])[0].text).toMatch(/encerrar/i);
  });
});

describe("Trigger de messages: cria/reagenda o Step 0 e cancela o Step 1", () => {
  it("mensagem do cliente cria o Step 0, vencendo 20min depois", async () => {
    const conv = await createConv(A.id, A.ids.contact, A.ids.channel);
    await sendIn(A.id, conv, A.ids.channel, "2026-01-01 10:00:00-03");
    const [task] = await taskFor(A.id, conv, 0);
    expect(task.status).toBe("agendado");
    expect(new Date(task.due_at as string).toISOString()).toBe(new Date("2026-01-01T13:20:00.000Z").toISOString());
  });

  it("segunda mensagem do cliente reagenda a MESMA tarefa, nunca duplica", async () => {
    const conv = await createConv(A.id, A.ids.contact, A.ids.channel);
    await sendIn(A.id, conv, A.ids.channel, "2026-01-01 10:00:00-03");
    const [before] = await taskFor(A.id, conv, 0);
    await sendIn(A.id, conv, A.ids.channel, "2026-01-01 10:05:00-03");
    const after = await taskFor(A.id, conv, 0);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before.id);
    expect(new Date(after[0].due_at as string).toISOString()).toBe(new Date("2026-01-01T13:25:00.000Z").toISOString());
  });

  it("segunda mensagem do cliente cancela um Step 1 (fechar) que estivesse pendente", async () => {
    const conv = await createConv(A.id, A.ids.contact, A.ids.channel);
    await sendIn(A.id, conv, A.ids.channel, "2026-01-01 10:00:00-03");
    const autoId = (await db.query("select id from automations where client_id = $1 and kind = 'encerramento'", [A.id])).rows[0].id;
    const step1 = String((await db.query(
      "insert into automation_runs (client_id, automation_id, conversation_id, contact_id, step, due_at, status, sent_at) values ($1, $2, $3, $4, 1, now(), 'agendado', now()) returning id",
      [A.id, autoId, conv, A.ids.contact],
    )).rows[0].id);
    await sendIn(A.id, conv, A.ids.channel, "2026-01-01 10:10:00-03");
    const after = (await db.query("select status from automation_runs where id = $1", [step1])).rows[0];
    expect(after.status).toBe("cancelado");
  });

  it("mensagem numa conversa com status='humano' não cria nem atualiza nada: a equipe está atendendo", async () => {
    const conv = await createConv(A.id, A.ids.contact, A.ids.channel, "humano");
    await sendIn(A.id, conv, A.ids.channel, "2026-01-01 10:00:00-03");
    expect(await taskFor(A.id, conv, 0)).toHaveLength(0);
  });

  it("mensagem 'out' (resposta da própria Naya/equipe/agendador) nunca reinicia o relógio do cliente", async () => {
    const conv = await createConv(A.id, A.ids.contact, A.ids.channel);
    await sendOut(A.id, conv, A.ids.channel);
    expect(await taskFor(A.id, conv, 0)).toHaveLength(0);
  });

  it("duas conversas diferentes do mesmo contato (canais diferentes) nunca colidem", async () => {
    const channel2 = String((await db.query(
      "insert into channels (client_id, kind, name, external_id) values ($1, 'instagram', 'Instagram', $2) returning id",
      [A.id, `ig-${++seq}`],
    )).rows[0].id);
    const convSite = await createConv(A.id, A.ids.contact, A.ids.channel);
    const convInstagram = await createConv(A.id, A.ids.contact, channel2);
    await sendIn(A.id, convSite, A.ids.channel, "2026-01-01 11:00:00-03");
    await sendIn(A.id, convInstagram, channel2, "2026-01-01 12:00:00-03");
    const [siteTask] = await taskFor(A.id, convSite, 0);
    const [igTask] = await taskFor(A.id, convInstagram, 0);
    expect(siteTask.id).not.toBe(igTask.id);
    expect(new Date(siteTask.due_at as string).toISOString()).not.toBe(new Date(igTask.due_at as string).toISOString());
  });

  it("isolamento: mensagem na conversa de uma empresa nunca cria tarefa pra outra", async () => {
    const convA = await createConv(A.id, A.ids.contact, A.ids.channel);
    const convB = await createConv(B.id, B.ids.contact, B.ids.channel);
    await sendIn(A.id, convA, A.ids.channel, "2026-01-01 10:00:00-03");
    expect(await taskFor(A.id, convA, 0)).toHaveLength(1);
    expect(await taskFor(B.id, convB, 0)).toHaveLength(0);
  });
});

describe("Trigger de conversations: transições ia<->humano", () => {
  it("ia -> humano: cancela Step 0 e Step 1 pendentes", async () => {
    const conv = await createConv(A.id, A.ids.contact, A.ids.channel);
    await sendIn(A.id, conv, A.ids.channel, "2026-01-01 10:00:00-03");
    const autoId = (await db.query("select id from automations where client_id = $1 and kind = 'encerramento'", [A.id])).rows[0].id;
    await db.query(
      "insert into automation_runs (client_id, automation_id, conversation_id, contact_id, step, due_at, status, sent_at) values ($1, $2, $3, $4, 1, now(), 'agendado', now())",
      [A.id, autoId, conv, A.ids.contact],
    );
    await db.query("update conversations set status = 'humano' where id = $1", [conv]);
    expect((await taskFor(A.id, conv, 0))[0].status).toBe("cancelado");
    expect((await taskFor(A.id, conv, 1))[0].status).toBe("cancelado");
  });

  // Decisão do dono (06/12/2026): o prazo conta a partir da devolução, não da última mensagem do cliente. Antes, uma conversa
  // antiga devolvida para a IA disparava "vou encerrar" na hora (visto no Instagram, cliente parado havia 41 dias).
  const within20min = (due: string, before: number, after: number) => {
    const t = new Date(due).getTime();
    expect(t).toBeGreaterThanOrEqual(before + 20 * 60 * 1000 - 1000);
    expect(t).toBeLessThanOrEqual(after + 20 * 60 * 1000 + 1000);
  };

  it("humano -> ia com o cliente escrevendo nas últimas 24 h: o aviso vence 20 min depois da devolução", async () => {
    const conv = await createConv(A.id, A.ids.contact, A.ids.channel);
    await sendIn(A.id, conv, A.ids.channel, new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString());
    await db.query("update conversations set status = 'humano' where id = $1", [conv]);
    const before = Date.now();
    await db.query("update conversations set status = 'ia' where id = $1", [conv]);
    const after = Date.now();
    const [task] = await taskFor(A.id, conv, 0);
    expect(task.status).toBe("agendado");
    within20min(task.due_at as string, before, after);
    expect(await taskFor(A.id, conv, 1)).toHaveLength(0);
  });

  it("humano -> ia com mais de 24 h de silêncio: nenhum aviso, só o fechamento silencioso 20 min depois", async () => {
    const conv = await createConv(A.id, A.ids.contact, A.ids.channel);
    await sendIn(A.id, conv, A.ids.channel, new Date(Date.now() - 41 * 24 * 60 * 60 * 1000).toISOString());
    expect((await taskFor(A.id, conv, 0))[0].status).toBe("agendado"); // o aviso de quando ele escreveu
    await db.query("update conversations set status = 'humano' where id = $1", [conv]);
    const before = Date.now();
    await db.query("update conversations set status = 'ia' where id = $1", [conv]);
    const after = Date.now();
    expect((await taskFor(A.id, conv, 0))[0].status).toBe("cancelado"); // nada de "vou encerrar" semanas depois
    const [close] = await taskFor(A.id, conv, 1);
    expect(close.status).toBe("agendado");
    within20min(close.due_at as string, before, after);
  });

  it("reagendar ao devolver recomeça a tarefa do zero (sem motivo antigo) e não toca a outra empresa", async () => {
    const conv = await createConv(A.id, A.ids.contact, A.ids.channel);
    await sendIn(A.id, conv, A.ids.channel, new Date(Date.now() - 10 * 60 * 1000).toISOString());
    await db.query("update automation_runs set status = 'fora_da_janela', reason = 'antigo', last_error = 'antigo' where conversation_id = $1 and step = 0", [conv]);
    await db.query("update conversations set status = 'humano' where id = $1", [conv]);
    await db.query("update conversations set status = 'ia' where id = $1", [conv]);
    const row = (await db.query("select status, reason, last_error from automation_runs where conversation_id = $1 and step = 0", [conv])).rows[0];
    expect(row).toEqual({ status: "agendado", reason: null, last_error: null });
    expect(await taskFor(B.id, conv, 0)).toHaveLength(0);
  });
});
