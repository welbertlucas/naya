// Motor do resumo diário (processDueDailySummaries/processDailySummaryFor): seleção por summary_hour e fuso de
// cada empresa, isolamento, ausência de destinatário, idempotência (claim), sucesso, falha e isolamento de falha
// entre empresas. Nenhum envio real: @/lib/email é mockado, nunca chama o Resend de verdade.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type ClientRow = { id: string; slug: string; name: string; timezone: string };
type Config = {
  clients: ClientRow[];
  hourByClient: Record<string, number>;
  targetsByClient: Record<string, string[]>;
  retryRows?: { client_id: string; day: string }[]; // resumos de hoje que falharam por erro temporário e ainda têm tentativa
  claimOk: Record<string, boolean>; // default true (reivindica); false simula "já enviado hoje" ou corrida perdida
};
let cfg: Config;
const updates: { clientId: string; day: string; patch: Record<string, unknown> }[] = [];
const sent: { to: string }[] = [];
let sendImpl: (to: string) => { ok: true; id: string } | { ok: false; error: string; transient?: true };
const keys: (string | undefined)[] = [];

function chain(resolve: () => Promise<{ data: unknown; error: unknown }>) {
  const obj: Record<string, unknown> = {};
  obj.eq = () => obj;
  obj.lt = () => obj;
  obj.gte = () => obj;
  obj.then = (onFulfilled: (v: { data: unknown; error: unknown }) => void) => resolve().then(onFulfilled);
  return obj;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "clients") return { select: () => chain(async () => ({ data: cfg.clients, error: null })) };
      if (table === "client_settings") {
        return { select: () => chain(async () => ({ data: Object.entries(cfg.hourByClient).map(([client_id, summary_hour]) => ({ client_id, summary_hour })), error: null })) };
      }
      if (table === "notification_targets") {
        // eq("client_id", x) é a última coisa que precisamos saber antes de resolver — capturado via closure.
        let clientId = "";
        const obj: Record<string, unknown> = {};
        obj.select = () => obj;
        obj.eq = (col: string, val: string) => { if (col === "client_id") clientId = val; return obj; };
        obj.then = (onFulfilled: (v: { data: unknown; error: unknown }) => void) =>
          Promise.resolve({ data: (cfg.targetsByClient[clientId] ?? []).map((address) => ({ address })), error: null }).then(onFulfilled);
        return obj;
      }
      if (table === "daily_summary_log") {
        return {
          select: () => chain(async () => ({ data: cfg.retryRows ?? [], error: null })),
          update: (patch: Record<string, unknown>) => {
            let clientId = "";
            let day = "";
            const obj: Record<string, unknown> = {};
            obj.eq = (col: string, val: string) => { if (col === "client_id") clientId = val; if (col === "day") day = val; return obj; };
            obj.then = (onFulfilled: (v: { data: unknown; error: unknown }) => void) => {
              updates.push({ clientId, day, patch });
              return Promise.resolve({ data: null, error: null }).then(onFulfilled);
            };
            return obj;
          },
        };
      }
      throw new Error(`tabela inesperada no mock: ${table}`);
    },
    rpc: async (name: string, args: { p_client_id: string }) => {
      if (name !== "claim_daily_summary") throw new Error(`rpc inesperada: ${name}`);
      const ok = cfg.claimOk[args.p_client_id] ?? true;
      return { data: ok ? [{ id: "log-1" }] : [], error: null };
    },
  }),
}));

vi.mock("@/lib/daily-summary", () => ({
  dailySummary: async () => ({
    day: "2026-09-30", summary: { conversations: 3, booked: 2, new_contacts: 1, ai_only_rate: 0.5 }, waiting: [], talk: [], topAd: null,
  }),
}));
vi.mock("@/lib/daily-summary-email", () => ({
  renderDailySummaryEmail: () => "<html></html>",
  dailySummarySubject: () => "Assunto",
}));
vi.mock("@/lib/email", () => ({ sendEmail: async (to: string, _s: string, _h: string, opts?: { idempotencyKey?: string }) => { keys.push(opts?.idempotencyKey); return sendImpl(to); } }));

const { processDueDailySummaries } = await import("@/lib/daily-summary-sender");

const CLIENT_A: ClientRow = { id: "empresa-a", slug: "a", name: "Empresa A", timezone: "America/Sao_Paulo" };
const CLIENT_B: ClientRow = { id: "empresa-b", slug: "b", name: "Empresa B", timezone: "America/Sao_Paulo" };

const base = (): Config => ({
  clients: [CLIENT_A, CLIENT_B],
  hourByClient: { "empresa-a": 8, "empresa-b": 8 },
  targetsByClient: { "empresa-a": ["dona-a@teste.com"], "empresa-b": ["dona-b@teste.com"] },
  claimOk: {},
});

describe("processDueDailySummaries", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T11:00:00Z")); }); // 8h em São Paulo
  afterEach(() => vi.useRealTimers());

  it("seleciona só as empresas cuja hora local bate com summary_hour", async () => {
    cfg = base(); cfg.hourByClient["empresa-b"] = 9; // não é a hora dela ainda
    updates.length = 0; sent.length = 0; sendImpl = (to) => (sent.push({ to }), { ok: true, id: "x" });
    const r = await processDueDailySummaries();
    expect(r.processed).toBe(1);
    expect(sent).toEqual([{ to: "dona-a@teste.com" }]);
  });

  it("usa o fuso de CADA empresa: mesma hora UTC, empresas em fusos diferentes, resultado diferente", async () => {
    cfg = base();
    cfg.clients = [CLIENT_A, { ...CLIENT_B, timezone: "America/Noronha" }]; // UTC-2: 11h UTC = 9h lá
    cfg.hourByClient = { "empresa-a": 8, "empresa-b": 9 };
    sent.length = 0; sendImpl = (to) => (sent.push({ to }), { ok: true, id: "x" });
    const r = await processDueDailySummaries();
    expect(r.processed).toBe(2); // as duas batem na própria hora local, mesmo instante UTC
  });

  it("isolamento: processar a empresa A nunca manda e-mail nem reivindica o dia da empresa B", async () => {
    cfg = base(); cfg.hourByClient["empresa-b"] = 20; // bem fora da hora
    updates.length = 0; sent.length = 0; sendImpl = () => ({ ok: true, id: "x" });
    await processDueDailySummaries();
    expect(updates.every((u) => u.clientId !== "empresa-b")).toBe(true);
    expect(sent.every((s) => s.to !== "dona-b@teste.com")).toBe(true);
  });

  it("empresa sem destinatário elegível: pulada sem erro, nunca reivindica o dia", async () => {
    cfg = base(); cfg.targetsByClient["empresa-a"] = [];
    updates.length = 0;
    const r = await processDueDailySummaries();
    expect(r.skipped).toBeGreaterThanOrEqual(1);
    expect(r.failed).toBe(0);
    expect(updates.some((u) => u.clientId === "empresa-a")).toBe(false);
  });

  it("idempotência: se o dia já foi reivindicado (enviado ou outra execução em andamento), pula sem mandar e-mail", async () => {
    cfg = base(); cfg.claimOk["empresa-a"] = false;
    sent.length = 0; sendImpl = (to) => (sent.push({ to }), { ok: true, id: "x" });
    const r = await processDueDailySummaries();
    expect(sent.some((s) => s.to === "dona-a@teste.com")).toBe(false);
    expect(r.skipped).toBeGreaterThanOrEqual(1);
  });

  it("execução repetida do cron no mesmo tick nunca duplica: a segunda chamada também não reivindica de novo", async () => {
    cfg = base(); sent.length = 0; sendImpl = () => ({ ok: true, id: "x" });
    await processDueDailySummaries();
    // Simula a segunda execução vendo que o dia já foi reivindicado (claim_daily_summary real devolveria vazio).
    cfg.claimOk["empresa-a"] = false; cfg.claimOk["empresa-b"] = false;
    sent.length = 0;
    const r2 = await processDueDailySummaries();
    expect(sent).toHaveLength(0);
    expect(r2.sent).toBe(0);
  });

  it("sucesso: marca 'enviado' com a contagem de destinatários", async () => {
    cfg = base(); cfg.targetsByClient["empresa-b"] = []; // só A processa, pra simplificar a asserção
    updates.length = 0; sendImpl = () => ({ ok: true, id: "x" });
    const r = await processDueDailySummaries();
    expect(r.sent).toBe(1);
    const u = updates.find((x) => x.clientId === "empresa-a");
    expect(u?.patch).toMatchObject({ status: "enviado", recipients: 1 });
  });

  it("falha de envio: registra o erro real do provedor, não mascara", async () => {
    cfg = base(); cfg.targetsByClient["empresa-b"] = [];
    updates.length = 0; sendImpl = () => ({ ok: false, error: "domínio do remetente não verificado" });
    const r = await processDueDailySummaries();
    expect(r.failed).toBe(1);
    const u = updates.find((x) => x.clientId === "empresa-a");
    expect(u?.patch).toMatchObject({ status: "falhou", error: "domínio do remetente não verificado" });
  });

  it("uma empresa com falha não impede o processamento da outra no mesmo ciclo", async () => {
    cfg = base();
    sendImpl = (to) => (to === "dona-a@teste.com" ? { ok: false, error: "erro no provedor" } : { ok: true, id: "x" });
    updates.length = 0;
    const r = await processDueDailySummaries();
    expect(r.failed).toBe(1);
    expect(r.sent).toBe(1);
    expect(updates.find((u) => u.clientId === "empresa-a")?.patch.status).toBe("falhou");
    expect(updates.find((u) => u.clientId === "empresa-b")?.patch.status).toBe("enviado");
  });
});

describe("F10: resumo diário e falha temporária do Resend", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T11:00:00Z")); keys.length = 0; updates.length = 0; }); // 8h em São Paulo
  afterEach(() => vi.useRealTimers());
  const onlyA = () => { cfg = base(); cfg.targetsByClient["empresa-b"] = []; };

  it("cada envio leva uma chave de idempotência estável (empresa + dia + destinatário): repetir não duplica", async () => {
    onlyA(); sendImpl = () => ({ ok: true, id: "x" });
    await processDueDailySummaries();
    await processDueDailySummaries();
    expect(keys).toEqual(["naya-resumo-empresa-a-2026-10-01-dona-a@teste.com", "naya-resumo-empresa-a-2026-10-01-dona-a@teste.com"]);
  });

  it("falha temporária (5xx/429) em todos os destinatários: falhou e marcada como reenviável", async () => {
    onlyA(); sendImpl = () => ({ ok: false, error: "Service unavailable", transient: true });
    await processDueDailySummaries();
    expect(updates.find((u) => u.clientId === "empresa-a")?.patch).toMatchObject({ status: "falhou", retryable: true });
  });

  it("falha definitiva (ex.: domínio não verificado): falhou e NÃO reenviável", async () => {
    onlyA(); sendImpl = () => ({ ok: false, error: "domínio do remetente não verificado" });
    await processDueDailySummaries();
    expect(updates.find((u) => u.clientId === "empresa-a")?.patch).toMatchObject({ status: "falhou", retryable: false });
  });

  it("mistura de erro temporário e definitivo: não é reenviável", async () => {
    onlyA(); cfg.targetsByClient["empresa-a"] = ["a@t.com", "b@t.com"];
    sendImpl = (to) => (to === "a@t.com" ? { ok: false, error: "503", transient: true } : { ok: false, error: "caixa inválida" });
    await processDueDailySummaries();
    expect(updates.find((u) => u.clientId === "empresa-a")?.patch).toMatchObject({ status: "falhou", retryable: false });
  });

  it("rodada futura do cron (hora local depois da hora do resumo): tenta de novo só quem falhou por erro temporário hoje", async () => {
    vi.setSystemTime(new Date("2026-10-01T13:00:00Z")); // 10h em São Paulo; o resumo é às 8h
    onlyA(); cfg.retryRows = [{ client_id: "empresa-a", day: "2026-10-01" }];
    sendImpl = () => ({ ok: true, id: "x" });
    const r = await processDueDailySummaries();
    expect(r).toMatchObject({ processed: 1, sent: 1 });
    expect(keys).toEqual(["naya-resumo-empresa-a-2026-10-01-dona-a@teste.com"]); // mesma chave da 1ª tentativa
  });

  it("sem falha temporária registrada, fora da hora do resumo não envia nada", async () => {
    vi.setSystemTime(new Date("2026-10-01T13:00:00Z"));
    onlyA(); cfg.retryRows = [];
    const r = await processDueDailySummaries();
    expect(r.processed).toBe(0);
    expect(keys).toHaveLength(0);
  });

  it("falha temporária de OUTRO dia não puxa o resumo de hoje", async () => {
    vi.setSystemTime(new Date("2026-10-01T13:00:00Z"));
    onlyA(); cfg.retryRows = [{ client_id: "empresa-a", day: "2026-09-30" }];
    const r = await processDueDailySummaries();
    expect(r.processed).toBe(0);
  });
});
