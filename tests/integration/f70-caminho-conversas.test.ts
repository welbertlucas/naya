// F70: conversation_path (migração 20261214000036). Cada conversa com mensagem no período cai em um grupo só (Naya resolveu, foi para a
// equipe, ficou sem resposta); a soma é o total. Isolamento: quem é de outra empresa vê zero; visitante não chama.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, staffUser, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
// Período isolado no passado: só as conversas criadas aqui têm mensagens nele.
const FROM = "2001-03-01T00:00:00Z", TO = "2001-04-01T00:00:00Z", IN = "2001-03-10T12:00:00Z";

const conv = async (opts: { status?: string; handoff?: boolean; msgs: string[] }) => {
  const id = String((await db.query("insert into conversations (client_id, contact_id, channel_id, status, handoff_at) values ($1, $2, $3, $4, $5) returning id",
    [A.id, A.ids.contact, A.ids.channel, opts.status ?? "ia", opts.handoff ? IN : null])).rows[0].id);
  for (const [i, author] of opts.msgs.entries()) {
    await db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, body, created_at) values ($1, $2, $3, $4, $5, 'x', $6)",
      [A.id, id, A.ids.channel, author === "contato" ? "in" : "out", author, new Date(Date.parse(IN) + i * 60000).toISOString()]);
  }
};
const path = async (who: { user: string } | null, client = A.id) => {
  const sql = "select public.conversation_path($1, $2, $3) as p";
  const r = who ? await db.as(who, sql, [client, FROM, TO]) : await db.query(sql, [client, FROM, TO]);
  return r.rows[0].p as Record<string, number>;
};

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "CPA");
  B = await company(db, "CPB");
  await conv({ msgs: ["contato", "ia"] }); // Naya resolveu
  await conv({ status: "encerrada", msgs: ["contato", "ia", "contato", "ia"] }); // Naya resolveu e encerrada
  await conv({ status: "humano", handoff: true, msgs: ["contato", "ia"] }); // foi para a equipe (passagem, sem resposta da equipe ainda)
  await conv({ status: "encerrada", msgs: ["contato", "equipe"] }); // equipe respondeu e encerrou
  await conv({ msgs: ["contato"] }); // sem resposta
  await conv({ status: "encerrada", msgs: ["contato", "sistema"] }); // só mensagem do sistema: conta como sem resposta
}, 90000);
afterAll(async () => db?.close());

describe("F70: caminho das conversas", () => {
  it("cada conversa em um grupo só, com as encerradas de cada grupo; a soma é o total", async () => {
    const p = await path(null);
    expect(p).toEqual({ total: 6, ia: 2, ia_closed: 1, equipe: 2, equipe_closed: 1, sem_resposta: 2, sem_resposta_closed: 1 });
    expect(p.ia + p.equipe + p.sem_resposta).toBe(p.total);
  });
  it("o dono da própria empresa vê os mesmos números", async () => {
    expect((await path({ user: A.owner })).total).toBe(6);
  });
  it("dono de outra empresa vê zero; visitante não chama", async () => {
    expect(await path({ user: B.owner })).toMatchObject({ total: 0, ia: 0, equipe: 0, sem_resposta: 0 });
    expect(await rejects(db.as("anon", "select public.conversation_path($1, $2, $3)", [A.id, FROM, TO]))).toMatch(/permission denied for function conversation_path/);
  });
  it("período sem mensagens dá zero", async () => {
    expect((await db.query("select public.conversation_path($1, '1990-01-01', '1990-02-01') as p", [A.id])).rows[0].p).toMatchObject({ total: 0 });
  });
});

// Migração 20261214000037: "resolvidas só pela IA" do painel e do relatório por canal batem com o Caminho das conversas.
// Antes, a conversa sem resposta nenhuma contava como resolvida pela IA (aqui seriam 4 de 6, não 2).
describe("só pela IA = a Naya respondeu (bate com o Caminho das conversas)", () => {
  it("panel_summary: ai_only é o grupo 'ia' e no_reply é o grupo 'sem resposta'", async () => {
    const s = (await db.as({ user: A.owner }, "select public.panel_summary($1, $2, $3) as s", [A.id, FROM, TO])).rows[0].s as Record<string, number>;
    const p = await path({ user: A.owner });
    expect([s.conversations, s.ai_only, s.no_reply]).toEqual([p.total, p.ia, p.sem_resposta]);
    expect([s.ai_only, s.no_reply]).toEqual([2, 2]);
    expect(Number(s.ai_only_rate)).toBe(0.3333);
  });
  it("report_channels: a soma dos canais dá o mesmo 'só pela IA'", async () => {
    const r = await db.as({ user: A.owner }, "select coalesce(sum(ai_only), 0) as n from public.report_channels($1, $2, $3)", [A.id, FROM, TO]);
    expect(Number(r.rows[0].n)).toBe(2);
  });
  it("staff_overview (painel da equipe Naya): o mesmo 'só pela IA' para a empresa", async () => {
    const staff = await staffUser(db);
    const o = (await db.as({ user: staff }, "select public.staff_overview($1, $2) as o", [FROM, TO])).rows[0].o as { clients: { id: string; conversations: number; ai_only: number }[] };
    const a = o.clients.find((c) => c.id === A.id)!;
    expect([Number(a.conversations), Number(a.ai_only)]).toEqual([6, 2]);
  });
  it("outra empresa continua vendo zero", async () => {
    const s = (await db.as({ user: B.owner }, "select public.panel_summary($1, $2, $3) as s", [A.id, FROM, TO])).rows[0].s as Record<string, number>;
    expect([s.conversations, s.ai_only, s.no_reply]).toEqual([0, 0, 0]);
  });
});
