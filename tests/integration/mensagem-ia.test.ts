// claim_crm_tasks: a trava de idempotência e a janela de elegibilidade do consumidor de mensagem_ia. O motor em
// TypeScript que decide o que fazer com cada tarefa reivindicada já é coberto em tests/unit/mensagem-ia.test.ts;
// aqui testa-se só a função de banco — claim atômico, janela de 24h e recuperação de 'processando' travado.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "AA");
}, 60000);
afterAll(async () => db?.close());

// Lote bem acima de qualquer uso real (worker de verdade usa 20): no job "Isolamento no Supabase completo"
// o banco é compartilhado por TODO o arquivo de testes de integração (ao contrário do PGlite, que nasce
// isolado por arquivo) — dezenas de outras empresas de fixture (company()) deixam sua própria tarefa
// 'mensagem_ia'/'fila' parada na mesma tabela. Um lote de 20 pode ser preenchido inteiro por elas antes de
// chegar na tarefa que este arquivo acabou de criar. Um lote bem maior garante que a nossa sempre entre,
// sem mudar o que está sendo testado (elegibilidade e claim atômico continuam os mesmos).
const claim = async (batch = 1000) => (await db.query("select * from claim_crm_tasks($1)", [batch])).rows;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600000).toISOString();
const insertTask = async (over: Partial<{ kind: string; status: string; created_at: string; send_after: string | null }> = {}) => {
  const kind = over.kind ?? "mensagem_ia";
  const status = over.status ?? "fila";
  const row = (await db.query(
    `insert into crm_tasks (client_id, contact_id, kind, reason, message, status, created_at, send_after)
     values ($1, $2, $3, 'Teste', 'Oi!', $4, coalesce($5, now()), $6) returning id, status, claimed_at`,
    [A.id, A.ids.contact, kind, status, over.created_at ?? null, over.send_after ?? null],
  )).rows[0];
  return row.id as string;
};

describe("claim_crm_tasks: elegibilidade e claim atômico", () => {
  it("reivindica uma tarefa 'fila' recente, marca 'processando' com claimed_at", async () => {
    const id = await insertTask();
    const rows = await claim();
    const mine = rows.find((r) => r.id === id)!;
    expect(mine).toBeTruthy();
    expect(mine.status).toBe("processando");
    expect(mine.claimed_at).toBeTruthy();
  });

  it("nunca reivindica kind='contato_equipe' (fila só de mensagem_ia)", async () => {
    const id = await insertTask({ kind: "contato_equipe" });
    const rows = await claim();
    expect(rows.some((r) => r.id === id)).toBe(false);
  });

  it("janela de elegibilidade: tarefa com mais de 24h NÃO é reivindicada (protege contra backlog antigo)", async () => {
    const old = await insertTask({ created_at: hoursAgo(25) });
    const rows = await claim();
    expect(rows.some((r) => r.id === old)).toBe(false);
    // confirma que continua em 'fila', intocada — não foi silenciosamente alterada
    const row = (await db.query("select status from crm_tasks where id = $1", [old])).rows[0];
    expect(row.status).toBe("fila");
  });

  it("tarefa de 23h59 (dentro da janela) é reivindicada normalmente", async () => {
    const id = await insertTask({ created_at: hoursAgo(23.98) });
    const rows = await claim();
    expect(rows.some((r) => r.id === id)).toBe(true);
  });

  it("send_after no futuro: não reivindica ainda", async () => {
    const id = await insertTask({ send_after: hoursFromNow(1) });
    const rows = await claim();
    expect(rows.some((r) => r.id === id)).toBe(false);
  });

  it("send_after no passado: reivindica normalmente (horário silencioso/funcionamento já passou)", async () => {
    const id = await insertTask({ send_after: hoursAgo(1 / 60) });
    const rows = await claim();
    expect(rows.some((r) => r.id === id)).toBe(true);
  });

  it("duas 'execuções do cron' tentando reivindicar ao mesmo tempo: a mesma tarefa nunca sai pras duas (for update skip locked)", async () => {
    const id = await insertTask();
    const [a, b] = await Promise.all([claim(), claim()]);
    const got = [...a, ...b].filter((r) => r.id === id);
    expect(got).toHaveLength(1);
  });

  it("tarefa presa em 'processando' há mais de 10 minutos é recuperada (worker anterior morreu no meio)", async () => {
    const id = await insertTask();
    await db.query("update crm_tasks set status = 'processando', claimed_at = now() - interval '11 minutes' where id = $1", [id]);
    const rows = await claim();
    expect(rows.some((r) => r.id === id)).toBe(true);
  });

  it("tarefa em 'processando' há poucos minutos NÃO é reivindicada de novo (ainda pode estar sendo tratada)", async () => {
    const id = await insertTask();
    await db.query("update crm_tasks set status = 'processando', claimed_at = now() - interval '2 minutes' where id = $1", [id]);
    const rows = await claim();
    expect(rows.some((r) => r.id === id)).toBe(false);
  });

  it("respeita o tamanho do lote (batch)", async () => {
    for (let i = 0; i < 5; i++) await insertTask();
    const rows = await claim(3);
    expect(rows.length).toBeLessThanOrEqual(3);
  });

  it("status 'enviada', 'feita' e 'cancelada' nunca são reivindicados de novo", async () => {
    const ids = await Promise.all([insertTask({ status: "enviada" }), insertTask({ status: "feita" }), insertTask({ status: "cancelada" })]);
    const rows = await claim(50);
    expect(ids.every((id) => !rows.some((r) => r.id === id))).toBe(true);
  });

  it("o check constraint de status aceita os 6 valores e recusa qualquer outro", async () => {
    for (const status of ["fila", "processando", "enviada", "feita", "cancelada", "falhou"]) {
      const id = await insertTask({ status });
      const row = (await db.query("select status from crm_tasks where id = $1", [id])).rows[0];
      expect(row.status).toBe(status);
    }
    let error = "";
    try {
      await insertTask({ status: "inventado" });
    } catch (e) {
      error = (e as Error).message;
    }
    expect(error).toMatch(/check constraint|violat/i);
  });
});
