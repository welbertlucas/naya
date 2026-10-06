// F05b + F10 no banco: estados novos de automation_runs (fora_da_janela, envio_incerto), colunas attempts / last_error /
// send_started_at, reclaim que preserva a marca de "envio iniciado", isolamento entre empresas e o teto de 3 tentativas
// do claim_daily_summary. A parte em TypeScript (quando marcar cada estado) está em tests/unit/envio-motor.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "EA");
  B = await company(db, "EB");
}, 60000);
afterAll(async () => db?.close());

const automation = async (c: Company, name: string) =>
  String((await db.query("insert into automations (client_id, kind, name, active) values ($1, 'lembrete', $2, true) returning id", [c.id, name])).rows[0].id);
let step = 0;
const insertRun = async (c: Company, auto: string, cols: Record<string, unknown> = {}) => {
  const row = { client_id: c.id, automation_id: auto, contact_id: c.ids.contact, step: step++, due_at: new Date(Date.now() - 3600_000).toISOString(), ...cols };
  const keys = Object.keys(row);
  const res = await db.query(`insert into automation_runs (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning *`, Object.values(row));
  return res.rows[0];
};

describe("automation_runs: estados e colunas novos", () => {
  it("aceita fora_da_janela e envio_incerto; segue recusando status inventado", async () => {
    const auto = await automation(A, "Estados");
    for (const status of ["fora_da_janela", "envio_incerto", "falhou", "agendado", "processando", "enviado", "concluido", "pulado", "cancelado"]) {
      expect((await insertRun(A, auto, { status })).status).toBe(status);
    }
    expect(await rejects(insertRun(A, auto, { status: "aguardando_modelo" }))).toMatch(/automation_runs_status_check|violates check/i);
    expect(await rejects(insertRun(A, auto, { status: "qualquer" }))).toMatch(/automation_runs_status_check|violates check/i);
  });

  it("attempts começa em 0; last_error e send_started_at começam vazios e guardam o que o motor grava", async () => {
    const auto = await automation(A, "Colunas");
    const r = await insertRun(A, auto);
    expect(r).toMatchObject({ attempts: 0, last_error: null, send_started_at: null });
    const upd = (await db.query(
      "update automation_runs set attempts = 2, last_error = '503: indisponível', send_started_at = now() where id = $1 returning attempts, last_error, send_started_at",
      [r.id],
    )).rows[0];
    expect(upd).toMatchObject({ attempts: 2, last_error: "503: indisponível" });
    expect(upd.send_started_at).not.toBeNull();
  });

  it("attempts não aceita nulo", async () => {
    const auto = await automation(A, "Nulo");
    const r = await insertRun(A, auto);
    expect(await rejects(db.query("update automation_runs set attempts = null where id = $1", [r.id]))).toMatch(/null|not-null/i);
  });
});

describe("claim_automation_runs com as colunas novas", () => {
  it("execução presa com envio iniciado volta ao lote COM send_started_at (o motor então não reenvia)", async () => {
    const auto = await automation(A, "Presa com marca");
    const stuck = await insertRun(A, auto, { status: "processando", claimed_at: new Date(Date.now() - 11 * 60_000).toISOString(), send_started_at: new Date(Date.now() - 12 * 60_000).toISOString(), attempts: 1 });
    const claimed = (await db.query("select id, status, attempts, send_started_at from claim_automation_runs(50)")).rows.find((r) => r.id === stuck.id);
    expect(claimed).toBeTruthy();
    expect(claimed!.status).toBe("processando");
    expect(claimed!.attempts).toBe(1);
    expect(claimed!.send_started_at).not.toBeNull();
  });

  it("nova tentativa agendada (status agendado, marca limpa, attempts preservado) é reivindicada normalmente", async () => {
    const auto = await automation(A, "Nova tentativa");
    const retry = await insertRun(A, auto, { status: "agendado", attempts: 2, last_error: "429", send_started_at: null });
    const claimed = (await db.query("select id, attempts, send_started_at from claim_automation_runs(50)")).rows.find((r) => r.id === retry.id);
    expect(claimed).toMatchObject({ attempts: 2, send_started_at: null });
  });

  it("fora_da_janela, envio_incerto e falhou são finais: nunca voltam ao lote, mesmo vencidos ou antigos", async () => {
    const auto = await automation(A, "Finais");
    const old = new Date(Date.now() - 3 * 86400_000).toISOString();
    const ids = [] as string[];
    for (const status of ["fora_da_janela", "envio_incerto", "falhou"]) ids.push((await insertRun(A, auto, { status, claimed_at: old, send_started_at: old })).id as string);
    const claimed = (await db.query("select id from claim_automation_runs(100)")).rows.map((r) => r.id);
    for (const id of ids) expect(claimed).not.toContain(id);
  });
});

describe("isolamento entre empresas (RLS) com os estados novos", () => {
  let runA: Record<string, unknown>;
  let autoA: string;
  beforeAll(async () => {
    autoA = await automation(A, "Isolamento A");
    runA = await insertRun(A, autoA, { status: "envio_incerto", last_error: "A Meta não respondeu", send_started_at: new Date().toISOString() });
    await insertRun(A, autoA, { status: "fora_da_janela", last_error: "131047: Re-engagement message" });
  });

  it("a equipe da empresa A lê as execuções em fora_da_janela / envio_incerto, com last_error e send_started_at", async () => {
    const rows = (await db.as({ user: A.owner }, "select status, last_error, send_started_at, attempts from automation_runs where automation_id = $1 order by status", [autoA])).rows;
    expect(rows.map((r) => r.status)).toEqual(["envio_incerto", "fora_da_janela"]);
    expect(rows[0].last_error).toBe("A Meta não respondeu");
  });

  it("a empresa B não enxerga nenhuma execução da A (nem pelos estados novos)", async () => {
    expect((await db.as({ user: B.owner }, "select id from automation_runs where automation_id = $1", [autoA])).rows).toHaveLength(0);
    expect((await db.as({ user: B.owner }, "select id from automation_runs where status in ('fora_da_janela', 'envio_incerto') and client_id = $1", [A.id])).rows).toHaveLength(0);
    expect((await db.as({ user: B.owner }, "select id from automation_runs where last_error is not null and client_id = $1", [A.id])).rows).toHaveLength(0);
  });

  it("a sessão não escreve nas colunas novas: só o servidor (service role) grava o estado do envio", async () => {
    const rows = (await db.as({ user: A.owner }, "update automation_runs set status = 'enviado', attempts = 0, send_started_at = null where id = $1 returning id", [runA.id])).rows;
    expect(rows).toHaveLength(0);
    expect(await rejects(db.as({ user: A.owner }, "insert into automation_runs (client_id, automation_id, contact_id, due_at, status) values ($1, $2, $3, now(), 'fora_da_janela')", [A.id, autoA, A.ids.contact]))).toMatch(/row-level security|violates|permission/i);
    const still = (await db.query("select status, send_started_at from automation_runs where id = $1", [runA.id])).rows[0];
    expect(still.status).toBe("envio_incerto");
    expect(still.send_started_at).not.toBeNull();
  });

  it("automation_stats conta os estados novos separados e só da empresa pedida", async () => {
    const stats = (await db.as({ user: A.owner }, "select status, n::int as n from automation_stats($1, now() - interval '30 days') where automation_id = $2 order by status", [A.id, autoA])).rows;
    expect(stats).toEqual([{ status: "envio_incerto", n: 1 }, { status: "fora_da_janela", n: 1 }]);
    // Pedir a empresa A estando logado como B não devolve nada dela.
    const leak = (await db.as({ user: B.owner }, "select status, n::int as n from automation_stats($1, now() - interval '30 days')", [A.id])).rows;
    expect(leak).toHaveLength(0);
  });

  it("o claim do agendador continua fechado para a sessão e para o visitante (revoke/grant explícito)", async () => {
    expect(await rejects(db.as({ user: A.owner }, "select * from claim_automation_runs(1)"))).toMatch(/permission denied/i);
    expect(await rejects(db.as("anon", "select * from claim_automation_runs(1)"))).toMatch(/permission denied/i);
  });
});

describe("claim_daily_summary: teto de 3 tentativas", () => {
  const claim = async (clientId: string, day: string) => (await db.query("select * from claim_daily_summary($1, $2)", [clientId, day])).rows;
  const fail = (id: unknown, retryable = true) => db.query("update daily_summary_log set status = 'falhou', error = '503', retryable = $2 where id = $1", [id, retryable]);

  it("1ª reivindicação: attempts = 1 e não reenviável", async () => {
    const [first] = await claim(A.id, "2026-11-01");
    expect(first).toMatchObject({ status: "processando", attempts: 1, retryable: false });
  });

  it("falha → reivindica de novo (attempts 2) → falha → reivindica de novo (attempts 3) → falha → NÃO reivindica mais", async () => {
    const [first] = await claim(A.id, "2026-11-02");
    await fail(first.id);
    const second = await claim(A.id, "2026-11-02");
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({ id: first.id, status: "processando", attempts: 2, error: null, retryable: false });
    await fail(first.id);
    const third = await claim(A.id, "2026-11-02");
    expect(third[0]).toMatchObject({ attempts: 3 });
    await fail(first.id);
    expect(await claim(A.id, "2026-11-02")).toHaveLength(0); // teto
    expect((await db.query("select status, attempts from daily_summary_log where id = $1", [first.id])).rows[0]).toMatchObject({ status: "falhou", attempts: 3 });
  });

  it("enviado continua definitivo e 'processando' de outra execução não é reivindicado", async () => {
    const [ok] = await claim(A.id, "2026-11-03");
    await db.query("update daily_summary_log set status = 'enviado' where id = $1", [ok.id]);
    expect(await claim(A.id, "2026-11-03")).toHaveLength(0);
    await claim(A.id, "2026-11-04");
    expect(await claim(A.id, "2026-11-04")).toHaveLength(0);
  });

  it("isolamento: o teto de uma empresa não afeta a outra, e a sessão não chama nem lê o claim da outra", async () => {
    const [a] = await claim(A.id, "2026-11-05");
    await fail(a.id);
    const [b] = await claim(B.id, "2026-11-05");
    expect(b).toMatchObject({ attempts: 1, client_id: B.id });
    expect((await db.as({ user: B.owner }, "select id from daily_summary_log where client_id = $1 and day = '2026-11-05'", [A.id])).rows).toHaveLength(0);
    expect(await rejects(db.as({ user: A.owner }, "select * from claim_daily_summary($1, '2026-11-06')", [A.id]))).toMatch(/permission denied/i);
    expect(await rejects(db.as("anon", "select * from claim_daily_summary($1, '2026-11-06')", [A.id]))).toMatch(/permission denied/i);
  });
});
