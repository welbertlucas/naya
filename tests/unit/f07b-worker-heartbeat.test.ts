// F07-B: batimento do automations-worker (dead-man's switch) e /api/health/worker. A tabela e os privilégios são provados em
// tests/integration/f07b-worker-heartbeat.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CACHE_MS, RATE_MAX } from "@/lib/health-db";
import { WORKER_STALE_MS, workerIsHealthy } from "@/lib/worker-health-rules";

const NOW = Date.parse("2026-10-09T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;

describe("F07-B: regra do batimento", () => {
  const ok = { last_started_at: ago(2 * MIN), last_ok_at: ago(2 * MIN) };
  it("batimento normal e fila vazia: em dia", () => {
    expect(workerIsHealthy(ok, false, NOW)).toBe(true);
  });
  it("tolerância de 15 minutos (3 rodadas): no limite ainda está em dia, um milissegundo depois não", () => {
    expect(WORKER_STALE_MS).toBe(15 * MIN);
    expect(workerIsHealthy({ last_started_at: ago(15 * MIN), last_ok_at: ago(15 * MIN) }, false, NOW)).toBe(true);
    expect(workerIsHealthy({ last_started_at: ago(15 * MIN + 1), last_ok_at: ago(2 * MIN) }, false, NOW)).toBe(false);
    expect(workerIsHealthy({ last_started_at: ago(2 * MIN), last_ok_at: ago(15 * MIN + 1) }, false, NOW)).toBe(false);
  });
  it("worker atrasado (não executou): a última rodada começou há mais de 15 min", () => {
    expect(workerIsHealthy({ last_started_at: ago(40 * MIN), last_ok_at: ago(40 * MIN) }, false, NOW)).toBe(false);
  });
  it("worker iniciado e não concluído / que falhou: começa sempre, mas a última rodada sem erro é antiga", () => {
    expect(workerIsHealthy({ last_started_at: ago(1 * MIN), last_ok_at: ago(30 * MIN) }, false, NOW)).toBe(false);
  });
  it("uma rodada em andamento ou uma falha isolada não dispara (a anterior sem erro ainda está dentro dos 15 min)", () => {
    expect(workerIsHealthy({ last_started_at: ago(1 * MIN), last_ok_at: ago(6 * MIN) }, false, NOW)).toBe(true);
  });
  it("fila vencida derruba mesmo com o worker batendo; fila vazia nunca é erro", () => {
    expect(workerIsHealthy(ok, true, NOW)).toBe(false);
    expect(workerIsHealthy(ok, false, NOW)).toBe(true);
  });
  it("sem linha de batimento, ou com datas vazias, é falha", () => {
    expect(workerIsHealthy(null, false, NOW)).toBe(false);
    expect(workerIsHealthy({ last_started_at: null, last_ok_at: ago(MIN) }, false, NOW)).toBe(false);
    expect(workerIsHealthy({ last_started_at: ago(MIN), last_ok_at: null }, false, NOW)).toBe(false);
  });
});

type Hb = { last_started_at: string | null; last_ok_at: string | null } | null;
type State = { hb: Hb; overdue: boolean; hbError?: boolean; queueError?: boolean; failWrites?: boolean; calls: string[]; writes: { op: string; row: Record<string, unknown> }[]; queueFilters: string[] };

function fakeAdmin(state: State) {
  const writeError = () => (state.failWrites ? { message: "falha simulada de gravação" } : null);
  return {
    from(table: string) {
      if (table === "worker_heartbeats") {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => { state.calls.push("lê batimento"); return { data: state.hb, error: state.hbError ? { message: "erro interno do banco" } : null }; } }) }),
          upsert: async (row: Record<string, unknown>) => { state.calls.push("grava início"); state.writes.push({ op: "upsert", row }); if (state.failWrites) throw new Error("rede caiu"); return { error: writeError() }; },
          update: (row: Record<string, unknown>) => ({ eq: async () => { state.calls.push("grava fim"); state.writes.push({ op: "update", row }); return { error: writeError() }; } }),
        };
      }
      if (table === "automation_runs") {
        const q = {
          select: () => q, eq: (c: string, v: string) => { state.queueFilters.push(`${c}=${v}`); return q; }, lt: (c: string) => { state.queueFilters.push(`${c}<`); return q; },
          or: (f: string) => { state.queueFilters.push(f); return q; },
          limit: async () => { state.calls.push("lê fila"); return { data: state.overdue ? [{ id: "x" }] : [], error: state.queueError ? { message: "erro" } : null }; },
        };
        return q;
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
  };
}
const newState = (over: Partial<State> = {}): State => ({ hb: { last_started_at: ago(2 * MIN), last_ok_at: ago(2 * MIN) }, overdue: false, calls: [], writes: [], queueFilters: [], ...over });

describe("F07-B: GET /api/health/worker", () => {
  beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); vi.doUnmock("@/lib/supabase/admin"); });
  async function route(state: State) {
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeAdmin(state) }));
    return await import("@/app/api/health/worker/route");
  }
  const req = (ip = "7.7.7.7") => new Request("https://app.exemplo/api/health/worker", { headers: { "x-forwarded-for": ip } });

  it("em dia e fila vazia: 200 {ok:true,worker:'ok'}, sem cookie nem login, sem cache de CDN", async () => {
    const { GET } = await route(newState());
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, worker: "ok" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["worker atrasado", { hb: { last_started_at: ago(40 * MIN), last_ok_at: ago(40 * MIN) } }],
    ["iniciado mas nunca concluído / falhando", { hb: { last_started_at: ago(MIN), last_ok_at: ago(30 * MIN) } }],
    ["fila vencida", { overdue: true }],
    ["sem linha de batimento", { hb: null }],
    ["erro ao ler o batimento", { hbError: true }],
    ["erro ao ler a fila", { queueError: true }],
  ] as [string, Partial<State>][])("%s: 503 {ok:false,worker:'error'} sem detalhe nenhum", async (_n, over) => {
    const { GET } = await route(newState(over));
    const res = await GET(req());
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ ok: false, worker: "error" });
    for (const leak of ["erro interno", "last_", "heartbeat", "automation", "agendado", "x-"]) expect(text).not.toContain(leak);
  });

  it("a fila olhada é só a principal (o e-mail marketing tem fila própria e pode ficar parado de propósito)", async () => {
    const st = newState();
    const { GET } = await route(st);
    await GET(req());
    expect(st.queueFilters).toEqual(expect.arrayContaining(["status=agendado", "due_at<", "channel.is.null,channel.neq.email"]));
  });

  it("cache de 45 s: segunda chamada não volta ao banco; passada a janela, volta", async () => {
    const st = newState();
    const { GET } = await route(st);
    await GET(req("1.1.1.1")); await GET(req("2.2.2.2"));
    expect(st.calls.filter((c) => c === "lê batimento")).toHaveLength(1);
    vi.setSystemTime(NOW + CACHE_MS + 1);
    await GET(req("1.1.1.1"));
    expect(st.calls.filter((c) => c === "lê batimento")).toHaveLength(2);
  });

  it("limite por IP: 429 com Retry-After e corpo mínimo; outro IP segue", async () => {
    const { GET } = await route(newState());
    for (let i = 0; i < RATE_MAX; i++) expect((await GET(req("6.6.6.6"))).status).toBe(200);
    const res = await GET(req("6.6.6.6"));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ ok: false });
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await GET(req("6.6.6.7"))).status).toBe(200);
  });

  it("a rota não importa o banco além do cliente de servidor e não lê variável nova", () => {
    const code = readFileSync(join(process.cwd(), "src/app/api/health/worker/route.ts"), "utf8").replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/process\.env/);
    expect(code).not.toMatch(/fetch\(/);
    expect(code).not.toMatch(/\.from\("(contacts|messages|conversations|clients)"\)/);
  });
});

describe("F07-B: rota do worker grava o batimento (POST /api/cron/automations)", () => {
  const RESULT = { processed: 2, sent: 1, done: 0, postponed: 0, skipped: 1, failed: 0 };
  let state: State;
  let order: string[];
  const processDueAutomations = vi.fn();
  const startDueExecutions = vi.fn();
  const processEmailMarketing = vi.fn();
  const retryParkedInbound = vi.fn();
  const checkGatewayConnections = vi.fn();
  const observeGatewayBackup = vi.fn(); // F47: observador do backup do gateway (isolado: sem rede e sem gravação extra)

  beforeEach(() => {
    vi.resetModules();
    state = newState();
    order = [];
    processDueAutomations.mockReset().mockImplementation(async () => { order.push("trabalho"); return RESULT; });
    startDueExecutions.mockReset().mockResolvedValue(1);
    processEmailMarketing.mockReset().mockResolvedValue({ processed: 3, sent: 3, skipped: 0, failed: 0, postponed: 0 });
    retryParkedInbound.mockReset().mockResolvedValue({ retried: 0, resolved: 0, failed: 0, gaveUp: 0 });
    checkGatewayConnections.mockReset().mockResolvedValue({ checked: 2, corrected: 1, failed: 0, concurrent: 0 });
    observeGatewayBackup.mockReset().mockResolvedValue({ status: "ok", candidates: 1 });
    vi.stubEnv("CRON_SECRET", "segredo-de-teste");
    vi.doMock("@/lib/supabase/admin", () => ({
      createAdminClient: () => {
        const db = fakeAdmin(state);
        const from = db.from.bind(db);
        return { from: (t: string) => { const b = from(t) as Record<string, (...a: unknown[]) => unknown>; return new Proxy(b, { get: (o, k: string) => (typeof o[k] === "function" ? (...a: unknown[]) => { order.push(`${k}`); return o[k](...a); } : o[k]) }); } };
      },
    }));
    vi.doMock("@/lib/automations", () => ({ processDueAutomations }));
    vi.doMock("@/lib/email-marketing", () => ({ processEmailMarketing, startDueExecutions }));
    vi.doMock("@/lib/inbound-retry", () => ({ retryParkedInbound }));
    vi.doMock("@/lib/gateway/health", () => ({ checkGatewayConnections }));
    vi.doMock("@/lib/gateway-backup-observer", () => ({ observeGatewayBackup }));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.doUnmock("@/lib/supabase/admin"); vi.doUnmock("@/lib/automations"); vi.doUnmock("@/lib/email-marketing"); vi.doUnmock("@/lib/inbound-retry"); vi.doUnmock("@/lib/gateway/health"); vi.spyOn(console, "error").mockRestore(); vi.doUnmock("@/lib/gateway-backup-observer"); });

  const post = async (auth?: string) => {
    const { POST } = await import("@/app/api/cron/automations/route");
    return POST(new Request("https://app.exemplo/api/cron/automations", { method: "POST", headers: auth ? { authorization: auth } : {} }));
  };

  it("sem autenticação (ou com segredo errado, ou sem CRON_SECRET): 401, não trabalha e NÃO grava batimento", async () => {
    expect((await post()).status).toBe(401);
    expect((await post("Bearer errado")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await post("Bearer ")).status).toBe(401);
    expect(processDueAutomations).not.toHaveBeenCalled();
    expect(state.writes).toEqual([]);
  });

  it("rodada normal: grava o início só depois do segredo e ANTES do trabalho, e o fim com last_ok_at e sem erro; a resposta é a de sempre", async () => {
    const res = await post("Bearer segredo-de-teste");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...RESULT, email: { started: 1, processed: 3, sent: 3, skipped: 0, failed: 0, postponed: 0 } });
    expect(state.writes.map((w) => w.op)).toEqual(["upsert", "update"]);
    expect(order.indexOf("upsert")).toBeLessThan(order.indexOf("trabalho"));
    expect(order.indexOf("trabalho")).toBeLessThan(order.indexOf("update"));
    expect(state.writes[0].row).toMatchObject({ worker: "automations" });
    expect(state.writes[0].row.last_started_at).toEqual(expect.any(String));
    const fim = state.writes[1].row;
    expect(fim.last_ok_at).toEqual(expect.any(String));
    expect(fim.last_finished_at).toEqual(expect.any(String));
    expect(fim.last_error).toBeNull();
    expect(fim.last_result).toMatchObject({ processed: 2, email: { started: 1 } });
  });

  it("F10: reprocesso das entradas não gravadas entra no batimento; se ele falhar, a resposta não muda e o batimento registra o erro", async () => {
    retryParkedInbound.mockResolvedValue({ retried: 2, resolved: 1, failed: 1, gaveUp: 0 });
    const res = await post("Bearer segredo-de-teste");
    expect(await res.json()).toEqual({ ...RESULT, email: { started: 1, processed: 3, sent: 3, skipped: 0, failed: 0, postponed: 0 } });
    expect(state.writes[1].row.last_result).toMatchObject({ inbound: { retried: 2, resolved: 1 } });
    state.writes.length = 0;
    retryParkedInbound.mockRejectedValue(new Error("tabela fora do ar"));
    expect((await post("Bearer segredo-de-teste")).status).toBe(200);
    const fim = state.writes[1].row;
    expect(fim).not.toHaveProperty("last_ok_at");
    expect(String(fim.last_error)).toContain("tabela fora do ar");
  });

  it("falha no processamento principal: registra o erro, NÃO atualiza last_ok_at e a rota continua falhando como antes (500)", async () => {
    processDueAutomations.mockRejectedValue(new Error("banco fora do ar"));
    await expect(post("Bearer segredo-de-teste")).rejects.toThrow("banco fora do ar");
    const fim = state.writes[1].row;
    expect(fim).not.toHaveProperty("last_ok_at");
    expect(String(fim.last_error)).toContain("processamento: banco fora do ar");
    expect(fim.last_finished_at).toEqual(expect.any(String));
  });

  it("erro engolido nas etapas de e-mail: a resposta continua igual à de antes, mas o batimento registra o erro e não conta como rodada sem erro", async () => {
    startDueExecutions.mockRejectedValue(new Error("falha ao abrir rodada"));
    processEmailMarketing.mockRejectedValue(new Error("falha ao enviar"));
    const res = await post("Bearer segredo-de-teste");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...RESULT, email: { started: 0 } }); // exatamente o que os .catch() devolviam
    const fim = state.writes[1].row;
    expect(fim).not.toHaveProperty("last_ok_at");
    expect(String(fim.last_error)).toBe("e-mail marketing: falha ao abrir rodada");
  });

  it("F47: a conferência do gateway entra no batimento (conferidas, corrigidas, falhas); a resposta da rota não muda e a rodada segue sem erro", async () => {
    checkGatewayConnections.mockResolvedValue({ checked: 3, corrected: 1, failed: 1, concurrent: 0, reasons: { sem_resposta: 1 } });
    const res = await post("Bearer segredo-de-teste");
    expect(await res.json()).toEqual({ ...RESULT, email: { started: 1, processed: 3, sent: 3, skipped: 0, failed: 0, postponed: 0 } });
    const fim = state.writes[1].row;
    expect(fim.last_result).toMatchObject({ gateway: { checked: 3, corrected: 1, failed: 1, concurrent: 0, reasons: { sem_resposta: 1 } } });
    expect(fim.last_ok_at).toEqual(expect.any(String)); // gateway com falha de consulta não é worker quebrado
    expect(fim.last_error).toBeNull();
  });

  it("F47: a conferência do gateway lançando erro não derruba a rodada: resposta igual, last_ok_at gravado, e o erro só em last_result.gateway", async () => {
    checkGatewayConnections.mockRejectedValue(new Error("tabela do gateway fora do ar"));
    const res = await post("Bearer segredo-de-teste");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...RESULT, email: { started: 1, processed: 3, sent: 3, skipped: 0, failed: 0, postponed: 0 } });
    const fim = state.writes[1].row;
    expect(fim.last_ok_at).toEqual(expect.any(String));
    expect(fim.last_error).toBeNull();
    expect(fim.last_result).toMatchObject({ gateway: { checked: 0, corrected: 0, failed: 0, concurrent: 0, urlUpdated: 0, reasons: {}, error: expect.stringContaining("fora do ar") } });
    expect(processDueAutomations).toHaveBeenCalledTimes(1);
  });

  it("F47: o observador do backup do gateway roda DEPOIS da conferência do gateway, entra só em last_result e a resposta da rota não muda", async () => {
    const calls: string[] = [];
    checkGatewayConnections.mockImplementation(async () => { calls.push("gateway"); return { checked: 1, corrected: 0, failed: 0, concurrent: 0 }; });
    observeGatewayBackup.mockImplementation(async () => { calls.push("backup"); return { status: "ok", candidates: 2 }; });
    const res = await post("Bearer segredo-de-teste");
    expect(await res.json()).toEqual({ ...RESULT, email: { started: 1, processed: 3, sent: 3, skipped: 0, failed: 0, postponed: 0 } });
    expect(calls).toEqual(["gateway", "backup"]);
    const fim = state.writes[1].row;
    expect(fim.last_result).toMatchObject({ gatewayBackup: { status: "ok", reason: null } });
    expect(fim.last_ok_at).toEqual(expect.any(String));
    expect(fim.last_error).toBeNull();
    expect(observeGatewayBackup).toHaveBeenCalledTimes(1);
  });

  it("F47: backup do gateway atrasado ou observador lançando erro NÃO derruba a rodada nem vira last_error do worker", async () => {
    observeGatewayBackup.mockResolvedValue({ status: "erro_github", reason: "github_auth" });
    let res = await post("Bearer segredo-de-teste");
    expect(res.status).toBe(200);
    let fim = state.writes[1].row;
    expect(fim.last_result).toMatchObject({ gatewayBackup: { status: "erro_github", reason: "github_auth" } });
    expect(fim.last_ok_at).toEqual(expect.any(String));
    expect(fim.last_error).toBeNull();
    state.writes.length = 0;
    observeGatewayBackup.mockRejectedValue(new Error("explodiu"));
    res = await post("Bearer segredo-de-teste");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...RESULT, email: { started: 1, processed: 3, sent: 3, skipped: 0, failed: 0, postponed: 0 } });
    fim = state.writes[1].row;
    expect(fim.last_result).toMatchObject({ gatewayBackup: { status: "erro_github", reason: "excecao" } });
    expect(fim.last_ok_at).toEqual(expect.any(String));
    expect(fim.last_error).toBeNull();
  });

  it("falha ao gravar o batimento (erro do banco ou exceção de rede) não derruba nem altera o resultado do worker", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.failWrites = true;
    const res = await post("Bearer segredo-de-teste");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...RESULT, email: { started: 1, processed: 3, sent: 3, skipped: 0, failed: 0, postponed: 0 } });
    expect(processDueAutomations).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalled(); // só log do servidor
  });
});

describe("F07-B: proxy", () => {
  const createServerClient = vi.fn();
  beforeEach(() => {
    vi.resetModules();
    createServerClient.mockReset().mockReturnValue({ auth: { getClaims: async () => ({ data: null }) } });
    vi.doMock("@supabase/ssr", () => ({ createServerClient }));
  });
  const call = async (path: string) => {
    const { proxy } = await import("@/proxy");
    return proxy(new NextRequest(`https://app.exemplo${path}`));
  };

  it("/api/health/worker passa sem login e sem montar o cliente de sessão; /api/health/db continua igual", async () => {
    for (const path of ["/api/health/worker", "/api/health/db"]) {
      const res = await call(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("location"), path).toBeNull();
    }
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it("só os caminhos exatos são dispensados: outros subcaminhos e as rotas protegidas seguem a regra normal", async () => {
    await call("/api/health/worker/outra");
    await call("/api/health/qualquer");
    expect(createServerClient).toHaveBeenCalledTimes(2);
    const res = await call("/c/empresa/conversas");
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });
});

describe("F07-B: sem configuração nova nem toque no cron", () => {
  it("nenhum código novo lê variável de ambiente além do CRON_SECRET que a rota já usava, nem faz chamada de saída", () => {
    for (const file of ["src/lib/worker-heartbeat.ts", "src/lib/worker-health-rules.ts", "src/app/api/health/worker/route.ts"]) {
      const code = readFileSync(join(process.cwd(), file), "utf8").replace(/\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/process\.env/);
      expect(code, file).not.toMatch(/fetch\(|healthchecks|uptimerobot/i);
    }
    const cron = readFileSync(join(process.cwd(), "src/app/api/cron/automations/route.ts"), "utf8").replace(/\/\/.*$/gm, "");
    expect([...cron.matchAll(/process\.env\.(\w+)/g)].map((m) => m[1])).toEqual(["CRON_SECRET"]);
  });
  it("a migration do batimento não agenda nem altera nenhum job do pg_cron nem a URL usada por eles", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261205000011_worker_heartbeat.sql"), "utf8").replace(/--.*$/gm, "");
    expect(sql).not.toMatch(/cron\.|net\.http|vercel\.app|create (or replace )?function|security definer/i);
  });
});
