// claim_daily_summary: a trava de idempotência do resumo diário. Testa a função SQL diretamente (o motor em
// TypeScript que decide QUANDO chamar isso já é coberto em tests/unit/daily-summary-sender.test.ts).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company, FIXTURE_SUMMARY_DAY } from "./fixtures";

// Todos os dias que esta suíte reivindica. Nenhum pode ser o dia da linha que a fixture cria (FIXTURE_SUMMARY_DAY).
const DAYS = ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08"];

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

// Anticolisão: a fixture antes gravava o resumo de "ontem" (current_date - 1) como 'enviado'. Com o relógio andando,
// esse dia caía num dos DAYS e o teste quebrava (no CI, em UTC, já às 21h de Brasília). Os instantes abaixo são os
// que quebravam: com o relógio forçado neles, a fixture não pode tocar em nenhum dia desta suíte.
describe("anticolisão: a fixture não depende do relógio", () => {
  it("o dia da fixture está fora dos dias desta suíte", () => {
    expect(DAYS).not.toContain(FIXTURE_SUMMARY_DAY);
  });

  it.each(["2026-10-04T15:00:00Z", "2026-10-05T01:30:00Z", "2026-10-06T02:59:00Z"])(
    "com o relógio em %s, todos os dias desta suíte continuam livres para uma empresa nova",
    async (instant) => {
      vi.useFakeTimers({ toFake: ["Date"] }); // o PGlite usa o relógio do processo: now()/current_date seguem o instante forçado
      vi.setSystemTime(new Date(instant));
      const other = await openDb();
      try {
        const C = await company(other, "CC");
        const fixtureDays = (await other.query("select day::text from daily_summary_log where client_id = $1", [C.id])).rows.map((r) => r.day);
        expect(fixtureDays).toEqual([FIXTURE_SUMMARY_DAY]);
        for (const day of DAYS) {
          const rows = (await other.query("select * from claim_daily_summary($1, $2)", [C.id, day])).rows;
          expect(rows, `dia ${day} já estava ocupado`).toHaveLength(1);
        }
      } finally {
        await other.close();
        vi.useRealTimers();
      }
    },
    60000,
  );
});
