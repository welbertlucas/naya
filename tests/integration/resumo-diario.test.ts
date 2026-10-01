// claim_daily_summary: a trava de idempotência do resumo diário. Testa a função SQL diretamente (o motor em
// TypeScript que decide QUANDO chamar isso já é coberto em tests/unit/daily-summary-sender.test.ts).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "AA");
  B = await company(db, "BB");
}, 60000);
afterAll(async () => db?.close());

const claim = async (clientId: string, day: string) => (await db.query("select * from claim_daily_summary($1, $2)", [clientId, day])).rows;

describe("claim_daily_summary: idempotência do resumo diário", () => {
  it("primeira reivindicação do dia: cria a linha, status 'processando'", async () => {
    const rows = await claim(A.id, "2026-10-01");
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("processando");
  });

  it("segunda reivindicação do MESMO dia enquanto a primeira ainda está 'processando': não reivindica de novo", async () => {
    await claim(A.id, "2026-10-02");
    const second = await claim(A.id, "2026-10-02");
    expect(second).toHaveLength(0); // já está 'processando' (não é 'falhou'), a condição do ON CONFLICT não bate
  });

  it("depois de marcado 'enviado', nunca mais é reivindicável no mesmo dia", async () => {
    const [first] = await claim(A.id, "2026-10-03");
    await db.query("update daily_summary_log set status = 'enviado', recipients = 1 where id = $1", [first.id]);
    const again = await claim(A.id, "2026-10-03");
    expect(again).toHaveLength(0);
    const row = (await db.query("select status from daily_summary_log where id = $1", [first.id])).rows[0];
    expect(row.status).toBe("enviado"); // intocado
  });

  it("depois de marcado 'falhou', PODE ser reivindicado de novo (reprocessamento futuro, sem mudança de schema)", async () => {
    const [first] = await claim(A.id, "2026-10-04");
    await db.query("update daily_summary_log set status = 'falhou', error = 'timeout do provedor' where id = $1", [first.id]);
    const retry = await claim(A.id, "2026-10-04");
    expect(retry).toHaveLength(1);
    expect(retry[0].id).toBe(first.id); // mesma linha, reaproveitada
    expect(retry[0].status).toBe("processando");
    expect(retry[0].error).toBeNull(); // limpo pro novo ciclo
  });

  it("dias diferentes da mesma empresa nunca colidem", async () => {
    const d1 = await claim(A.id, "2026-10-05");
    const d2 = await claim(A.id, "2026-10-06");
    expect(d1).toHaveLength(1);
    expect(d2).toHaveLength(1);
    expect(d1[0].id).not.toBe(d2[0].id);
  });

  it("isolamento: reivindicar o resumo de uma empresa nunca cria nem afeta linha de outra", async () => {
    await claim(A.id, "2026-10-07");
    const bRows = await db.query("select * from daily_summary_log where client_id = $1 and day = '2026-10-07'", [B.id]);
    expect(bRows.rows).toHaveLength(0);
    const bClaim = await claim(B.id, "2026-10-07");
    expect(bClaim).toHaveLength(1);
    expect(bClaim[0].client_id).toBe(B.id);
  });

  it("duas 'execuções do cron' tentando reivindicar o mesmo dia da mesma empresa: só uma consegue (idempotência sob concorrência)", async () => {
    const day = "2026-10-08";
    const [a, b] = await Promise.all([claim(A.id, day), claim(A.id, day)]);
    const claimed = [...a, ...b];
    expect(claimed).toHaveLength(1); // só uma das duas tentativas "ganhou"
  });
});
