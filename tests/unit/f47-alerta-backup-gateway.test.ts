// F47: alerta do backup do gateway. O worker observa o release do GitHub (token só de leitura), guarda a data do último backup VÁLIDO em
// worker_heartbeats ('gateway_backup') e /api/health/gateway-backup avisa o monitor externo quando ela passa de 36 h.
// Aqui: regra pura, observador com GitHub e banco simulados, rota, proxy e guardas estáticas. Nada toca rede nem banco de verdade.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observeGatewayBackup } from "@/lib/gateway-backup-observer";
import { digestAgrees, GATEWAY_BACKUP_MIN_BYTES, listCandidates, parseShaFile } from "@/lib/gateway-backup-rules";
import { backupIsHealthy, BACKUP_STALE_MS } from "@/lib/backup-health-rules";
import { CACHE_MS, RATE_MAX } from "@/lib/health-db";

const NOW = Date.parse("2026-10-19T12:00:00.000Z");
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const TOKEN = "github_pat_FAKE_TOKEN_PARA_TESTE_NAO_VAZAR_1234567890";
const HEX = "a".repeat(64);
const HEX2 = "b".repeat(64);

type RawAsset = { id: number; name: string; state: string; size: number; created_at: string; digest?: string | null };
const ageName = (stamp: string) => `naya-gateway-${stamp}.dump.age`;
const asset = (id: number, name: string, over: Partial<RawAsset> = {}): RawAsset => ({ id, name, state: "uploaded", size: 154554, created_at: iso(NOW - 2 * HOUR), digest: null, ...over });
const pair = (n: number, stamp: string, agoMs: number, digest: string | null = `sha256:${HEX}`) => [
  asset(n * 10 + 1, ageName(stamp), { created_at: iso(NOW - agoMs), digest }),
  asset(n * 10 + 2, `${ageName(stamp)}.sha256`, { size: 105, created_at: iso(NOW - agoMs) }),
];

describe("F47: regras puras do backup do gateway", () => {
  it("par .age + .sha256 publicado e recente: um candidato", () => {
    const c = listCandidates({ assets: pair(1, "20261018T194422Z", 3 * HOUR) }, NOW);
    expect(c).toHaveLength(1);
    expect(c[0].age.name).toBe(ageName("20261018T194422Z"));
  });

  it("ordena do mais novo para o mais antigo", () => {
    const c = listCandidates({ assets: [...pair(1, "20261015T030000Z", 80 * HOUR), ...pair(2, "20261018T030000Z", 9 * HOUR), ...pair(3, "20261016T030000Z", 60 * HOUR)] }, NOW);
    expect(c.map((x) => x.age.name)).toEqual([ageName("20261018T030000Z"), ageName("20261016T030000Z"), ageName("20261015T030000Z")]);
  });

  it.each([
    ["sem o .sha256 irmão", { assets: [pair(1, "20261018T194422Z", HOUR)[0]] }],
    ["asset em estado diferente de uploaded", { assets: pair(1, "20261018T194422Z", HOUR).map((a) => ({ ...a, state: "starter" })) }],
    ["arquivo menor que o mínimo", { assets: [asset(1, ageName("20261018T194422Z"), { size: GATEWAY_BACKUP_MIN_BYTES - 1 }), pair(1, "20261018T194422Z", HOUR)[1]] }],
    ["nome fora do padrão", { assets: [asset(1, "backup.dump.age"), asset(2, "backup.dump.age.sha256", { size: 105 })] }],
    ["data de criação no futuro", { assets: pair(1, "20261018T194422Z", -2 * HOUR) }],
    ["sem a lista de assets", {}],
    ["release nulo", null],
    ["release que não é objeto", "texto"],
    ["assets que não é lista", { assets: "x" }],
    ["asset com campos de tipo errado", { assets: [{ id: "1", name: 5, state: null, size: "grande", created_at: 7 }] }],
  ])("%s: nenhum candidato", (_n, release) => {
    expect(listCandidates(release, NOW)).toEqual([]);
  });

  it("o .sha256 de tamanho absurdo é recusado", () => {
    const [age, sha] = pair(1, "20261018T194422Z", HOUR);
    expect(listCandidates({ assets: [age, { ...sha, size: 100_000 }] }, NOW)).toEqual([]);
  });

  it("parseShaFile só aceita '<64 hex minúsculos>  <nome do mesmo arquivo>'", () => {
    const name = ageName("20261018T194422Z");
    expect(parseShaFile(`${HEX}  ${name}\n`, name)).toBe(HEX);
    expect(parseShaFile(`${HEX}  ${name}`, name)).toBe(HEX);
    expect(parseShaFile(`${HEX}  ${ageName("20261017T000000Z")}\n`, name)).toBeNull(); // nome de outro arquivo
    expect(parseShaFile(`${HEX} ${name}\n`, name)).toBeNull(); // um espaço só
    expect(parseShaFile(`${HEX.toUpperCase()}  ${name}\n`, name)).toBeNull();
    expect(parseShaFile(`${HEX.slice(1)}  ${name}\n`, name)).toBeNull();
    expect(parseShaFile(`${HEX}  ${name}\nlixo`, name)).toBeNull();
    expect(parseShaFile("", name)).toBeNull();
  });

  it("digestAgrees: sem digest aceita; com digest precisa ser o mesmo hash", () => {
    expect(digestAgrees(null, HEX)).toBe(true);
    expect(digestAgrees(`sha256:${HEX}`, HEX)).toBe(true);
    expect(digestAgrees(`SHA256:${HEX.toUpperCase()}`, HEX)).toBe(true);
    expect(digestAgrees(`sha256:${HEX2}`, HEX)).toBe(false);
    expect(digestAgrees("md5:abc", HEX)).toBe(false);
  });

  it("a tolerância é a MESMA do backup da F06 (36 h): no limite está em dia, um milissegundo depois não", () => {
    expect(BACKUP_STALE_MS).toBe(36 * HOUR);
    expect(backupIsHealthy({ last_ok_at: iso(NOW - 36 * HOUR) }, NOW)).toBe(true);
    expect(backupIsHealthy({ last_ok_at: iso(NOW - 36 * HOUR - 1) }, NOW)).toBe(false);
    expect(backupIsHealthy(null, NOW)).toBe(false);
  });
});

// ---------- observador ----------
const REL_URL = "https://api.github.com/repos/welbertlucas/naya-gateway-backups/releases/tags/backups";
const shaUrl = (id: number) => `https://api.github.com/repos/welbertlucas/naya-gateway-backups/releases/assets/${id}`;
type Reply = { status: number; body: string } | "throw" | "hang";
type Fx = { replies: Map<string, Reply>; calls: { url: string; headers: Record<string, string> }[]; writes: Record<string, unknown>[]; dbError?: boolean; dbThrows?: boolean };
const newFx = (): Fx => ({ replies: new Map(), calls: [], writes: [] });
const fakeFetch = (fx: Fx) => (async (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => {
  fx.calls.push({ url, headers: { ...(init?.headers ?? {}) } });
  const r = fx.replies.get(url);
  if (!r) throw new Error(`url inesperada: ${url}`);
  if (r === "throw") throw new Error(`rede caiu com ${TOKEN}`); // se o observador repassar esta mensagem, o teste do token acusa
  if (r === "hang") return await new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("abort"))));
  return new Response(r.body, { status: r.status });
}) as unknown as typeof fetch;
const fakeDb = (fx: Fx) => () => ({
  from: (table: string) => {
    if (table !== "worker_heartbeats") throw new Error(`tabela inesperada: ${table}`);
    return {
      upsert: async (row: Record<string, unknown>, opts?: { onConflict?: string }) => {
        if (fx.dbThrows) throw new Error(`banco caiu com ${TOKEN}`);
        fx.writes.push({ ...row, __onConflict: opts?.onConflict });
        return { error: fx.dbError ? { message: "erro do banco" } : null };
      },
    };
  },
}) as never;
const okRelease = (assets: RawAsset[]): Reply => ({ status: 200, body: JSON.stringify({ assets }) });
const run = (fx: Fx, over: Record<string, unknown> = {}) => observeGatewayBackup({ token: TOKEN, fetchImpl: fakeFetch(fx), now: () => NOW, db: fakeDb(fx), ...over });
const setupOk = (fx: Fx, assets = pair(1, "20261018T194422Z", 3 * HOUR), hex = HEX) => {
  fx.replies.set(REL_URL, okRelease(assets));
  fx.replies.set(shaUrl(assets[1].id), { status: 200, body: `${hex}  ${assets[0].name}\n` });
};

describe("F47: observador do backup do gateway", () => {
  let consoleOut: string[];
  beforeEach(() => {
    consoleOut = [];
    for (const m of ["warn", "error", "log", "info"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { consoleOut.push(a.map(String).join(" ")); });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it("backup válido: grava a DATA DO BACKUP (não a da consulta), limpa o erro e usa a linha 'gateway_backup'", async () => {
    const fx = newFx(); setupOk(fx);
    const r = await run(fx);
    expect(r).toEqual({ status: "ok", candidates: 1 });
    expect(fx.writes).toHaveLength(1);
    const w = fx.writes[0];
    expect(w).toMatchObject({ worker: "gateway_backup", last_error: null, last_result: { candidates: 1, verified: true }, __onConflict: "worker" });
    expect(w.last_ok_at).toBe(iso(NOW - 3 * HOUR)); // data do arquivo
    expect(w.last_started_at).toBe(iso(NOW));
  });

  it("consulta só o release e o .sha256 do mais novo, com o token no cabeçalho Authorization e só em api.github.com", async () => {
    const fx = newFx(); setupOk(fx);
    await run(fx);
    expect(fx.calls.map((c) => c.url)).toEqual([REL_URL, shaUrl(12)]);
    for (const c of fx.calls) { expect(c.url.startsWith("https://api.github.com/")).toBe(true); expect(c.headers.Authorization).toBe(`Bearer ${TOKEN}`); }
    expect(fx.calls[1].headers.Accept).toBe("application/octet-stream");
  });

  it("sem token: não consulta, não grava nada (o endpoint segue 503 até existir um backup observado)", async () => {
    const fx = newFx();
    for (const token of ["", "   "]) expect(await run(fx, { token })).toEqual({ status: "sem_token" });
    expect(fx.calls).toEqual([]);
    expect(fx.writes).toEqual([]);
  });

  it.each([
    [401, "github_auth"], [403, "github_auth"], [404, "release_nao_encontrado"], [429, "github_limite"], [500, "github_indisponivel"], [503, "github_indisponivel"], [418, "http_418"],
  ])("GitHub responde %i: erro_github (%s), registra o motivo e NÃO grava last_ok_at", async (status, reason) => {
    const fx = newFx(); fx.replies.set(REL_URL, { status, body: "{}" });
    const r = await run(fx);
    expect(r).toMatchObject({ status: "erro_github", reason });
    expect(fx.writes).toHaveLength(1);
    expect(fx.writes[0]).not.toHaveProperty("last_ok_at");
    expect(fx.writes[0]).toMatchObject({ last_error: reason });
  });

  it("falha de rede: sem_resposta, sem repassar o texto do erro, sem last_ok_at", async () => {
    const fx = newFx(); fx.replies.set(REL_URL, "throw");
    const r = await run(fx);
    expect(r).toMatchObject({ status: "erro_github", reason: "sem_resposta" });
    expect(fx.writes[0]).not.toHaveProperty("last_ok_at");
  });

  it("tempo esgotado (8 s): aborta a consulta e registra sem_resposta", async () => {
    vi.useFakeTimers();
    const fx = newFx(); fx.replies.set(REL_URL, "hang");
    const p = run(fx);
    await vi.advanceTimersByTimeAsync(8001);
    expect(await p).toMatchObject({ status: "erro_github", reason: "sem_resposta" });
    expect(fx.writes[0]).not.toHaveProperty("last_ok_at");
  });

  it("resposta que não é JSON, ou grande demais: erro_github e sem last_ok_at", async () => {
    let fx = newFx(); fx.replies.set(REL_URL, { status: 200, body: "<html>" });
    expect(await run(fx)).toMatchObject({ status: "erro_github", reason: "resposta_ilegivel" });
    fx = newFx(); fx.replies.set(REL_URL, { status: 200, body: "x".repeat(2_000_001) });
    expect(await run(fx)).toMatchObject({ status: "erro_github", reason: "resposta_grande_demais" });
    expect(fx.writes[0]).not.toHaveProperty("last_ok_at");
  });

  it("release sem nenhum backup que pareça válido: sem_backup_valido, sem last_ok_at", async () => {
    const fx = newFx(); fx.replies.set(REL_URL, okRelease([]));
    expect(await run(fx)).toMatchObject({ status: "sem_backup_valido", candidates: 0 });
    expect(fx.writes[0]).not.toHaveProperty("last_ok_at");
    expect(fx.writes[0]).toMatchObject({ last_error: "sem_backup_valido" });
  });

  it("checksum publicado que NÃO bate com o arquivo: este backup não vale e o anterior é conferido", async () => {
    const fx = newFx();
    const assets = [...pair(2, "20261018T030000Z", 9 * HOUR, `sha256:${HEX}`), ...pair(1, "20261017T030000Z", 33 * HOUR, `sha256:${HEX2}`)];
    fx.replies.set(REL_URL, okRelease(assets));
    fx.replies.set(shaUrl(assets[1].id), { status: 200, body: `${HEX2}  ${assets[0].name}\n` }); // mais novo: .sha256 diz HEX2, digest diz HEX -> não confere
    fx.replies.set(shaUrl(assets[3].id), { status: 200, body: `${HEX2}  ${assets[2].name}\n` }); // anterior: confere
    const r = await run(fx);
    expect(r).toEqual({ status: "ok", candidates: 2 });
    expect(fx.writes[0].last_ok_at).toBe(iso(NOW - 33 * HOUR)); // vale a data do anterior, não a do que falhou
  });

  it("todos os candidatos conferidos com checksum divergente: sem_backup_valido (checksum_nao_confere) e sem last_ok_at", async () => {
    const fx = newFx();
    const assets = pair(1, "20261018T194422Z", 3 * HOUR, `sha256:${HEX}`);
    fx.replies.set(REL_URL, okRelease(assets));
    fx.replies.set(shaUrl(assets[1].id), { status: 200, body: `${HEX2}  ${assets[0].name}\n` });
    expect(await run(fx)).toMatchObject({ status: "sem_backup_valido", reason: "checksum_nao_confere" });
    expect(fx.writes[0]).not.toHaveProperty("last_ok_at");
  });

  it("não consegue baixar o .sha256: NÃO afirma nada (erro_github) e não grava data nova", async () => {
    const fx = newFx(); setupOk(fx);
    fx.replies.set(shaUrl(12), { status: 500, body: "" });
    expect(await run(fx)).toMatchObject({ status: "erro_github", reason: "github_indisponivel" });
    expect(fx.writes[0]).not.toHaveProperty("last_ok_at");
  });

  it("o .sha256 com conteúdo malformado ou de outro arquivo invalida o candidato", async () => {
    const fx = newFx(); setupOk(fx);
    fx.replies.set(shaUrl(12), { status: 200, body: "isto não é um checksum" });
    expect(await run(fx)).toMatchObject({ status: "sem_backup_valido", reason: "checksum_nao_confere" });
  });

  it("confere no máximo 3 candidatos (não varre o release inteiro)", async () => {
    const fx = newFx();
    const assets = [1, 2, 3, 4, 5].flatMap((n) => pair(n, `2026101${n}T030000Z`, (10 * n) * HOUR, `sha256:${HEX}`));
    fx.replies.set(REL_URL, okRelease(assets));
    for (let n = 1; n <= 5; n++) fx.replies.set(shaUrl(n * 10 + 2), { status: 200, body: `${HEX2}  ${ageName(`2026101${n}T030000Z`)}\n` });
    await run(fx);
    expect(fx.calls.filter((c) => c.url.includes("/releases/assets/"))).toHaveLength(3);
  });

  it("falha ao gravar o batimento: erro_gravacao, sem lançar", async () => {
    let fx = newFx(); setupOk(fx); fx.dbError = true;
    expect(await run(fx)).toMatchObject({ status: "erro_gravacao" });
    fx = newFx(); setupOk(fx); fx.dbThrows = true;
    expect(await run(fx)).toMatchObject({ status: "erro_gravacao" });
  });

  it("nunca lança, mesmo com fetch quebrado de forma inesperada", async () => {
    const fx = newFx();
    const r = await observeGatewayBackup({ token: TOKEN, fetchImpl: (() => { throw new Error("explodiu"); }) as unknown as typeof fetch, now: () => NOW, db: fakeDb(fx) });
    expect(r.status).toBe("erro_github");
  });

  it("o TOKEN nunca aparece em log, em resultado nem no que é gravado, em nenhum cenário de falha", async () => {
    const scenarios: [string, (fx: Fx) => void][] = [
      ["ok", (fx) => setupOk(fx)],
      ["401", (fx) => fx.replies.set(REL_URL, { status: 401, body: `{"message":"Bad credentials ${TOKEN}"}` })],
      ["rede", (fx) => fx.replies.set(REL_URL, "throw")],
      ["json ruim", (fx) => fx.replies.set(REL_URL, { status: 200, body: TOKEN })],
      ["banco", (fx) => { setupOk(fx); fx.dbThrows = true; }],
    ];
    for (const [, prep] of scenarios) {
      const fx = newFx(); prep(fx);
      const r = await run(fx);
      const everything = JSON.stringify({ r, writes: fx.writes }) + consoleOut.join("\n");
      expect(everything).not.toContain(TOKEN);
      expect(everything).not.toContain("github_pat_");
    }
  });

  it("não repete o mesmo aviso a cada rodada (só quando o motivo muda)", async () => {
    const fx = newFx(); fx.replies.set(REL_URL, { status: 404, body: "{}" });
    await run(fx); const first = consoleOut.length;
    await run(fx); await run(fx);
    expect(consoleOut.length).toBe(first);
  });
});

// ---------- rota pública ----------
type Row = { last_ok_at: string | null } | null;
type RouteState = { row: Row; error?: boolean; calls: string[]; filters: string[] };
const routeAdmin = (st: RouteState) => ({
  from(table: string) {
    if (table !== "worker_heartbeats") throw new Error(`tabela inesperada: ${table}`);
    return {
      select: (cols: string) => {
        st.filters.push(`select ${cols}`);
        return { eq: (c: string, v: string) => { st.filters.push(`${c}=${v}`); return { maybeSingle: async () => { st.calls.push("lê"); return { data: st.row, error: st.error ? { message: "erro interno do banco" } : null }; } }; } };
      },
    };
  },
});
const newRoute = (over: Partial<RouteState> = {}): RouteState => ({ row: { last_ok_at: iso(NOW - 5 * HOUR) }, calls: [], filters: [], ...over });

describe("F47: GET /api/health/gateway-backup", () => {
  beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); vi.doUnmock("@/lib/supabase/admin"); });
  async function route(st: RouteState) {
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => routeAdmin(st) }));
    return await import("@/app/api/health/gateway-backup/route");
  }
  const req = (ip = "7.7.7.7") => new Request("https://app.exemplo/api/health/gateway-backup", { headers: { "x-forwarded-for": ip } });

  it("backup válido recente: 200 {ok:true,gateway_backup:'ok'}, sem cache de CDN", async () => {
    const { GET } = await route(newRoute());
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, gateway_backup: "ok" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("lê só a linha 'gateway_backup' e só a coluna last_ok_at", async () => {
    const st = newRoute(); const { GET } = await route(st);
    await GET(req());
    expect(st.filters).toEqual(["select last_ok_at", "worker=gateway_backup"]);
  });

  it.each([
    ["backup velho (mais de 36 h)", { row: { last_ok_at: iso(NOW - 40 * HOUR) } }],
    ["sem linha (nunca observado)", { row: null }],
    ["data vazia", { row: { last_ok_at: null } }],
    ["erro ao ler", { error: true }],
  ] as [string, Partial<RouteState>][])("%s: 503 {ok:false,gateway_backup:'error'} sem detalhe nenhum", async (_n, over) => {
    const { GET } = await route(newRoute(over));
    const res = await GET(req());
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ ok: false, gateway_backup: "error" });
    for (const leak of ["erro interno", "last_", "heartbeat", "worker", "2026", "dump", ".age", "github"]) expect(text).not.toContain(leak);
  });

  it("cache de 45 s e limite por IP", async () => {
    const st = newRoute(); const { GET } = await route(st);
    await GET(req("1.1.1.1")); await GET(req("2.2.2.2"));
    expect(st.calls).toHaveLength(1);
    vi.setSystemTime(NOW + CACHE_MS + 1);
    await GET(req("1.1.1.1"));
    expect(st.calls).toHaveLength(2);
    for (let i = 0; i < RATE_MAX; i++) await GET(req("6.6.6.6"));
    const res = await GET(req("6.6.6.6"));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ ok: false });
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("F47: proxy deixa o novo endpoint passar sem login", () => {
  const createServerClient = vi.fn();
  beforeEach(() => {
    vi.resetModules();
    createServerClient.mockReset().mockReturnValue({ auth: { getClaims: async () => ({ data: null }) } });
    vi.doMock("@supabase/ssr", () => ({ createServerClient }));
  });
  const call = async (path: string) => { const { proxy } = await import("@/proxy"); return proxy(new NextRequest(`https://app.exemplo${path}`)); };

  it("/api/health/gateway-backup passa sem sessão; os outros endpoints de saúde seguem iguais; subcaminhos seguem a regra normal", async () => {
    for (const path of ["/api/health/gateway-backup", "/api/health/backup", "/api/health/worker", "/api/health/db"]) {
      const res = await call(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("location"), path).toBeNull();
    }
    expect(createServerClient).not.toHaveBeenCalled();
    await call("/api/health/gateway-backup/outra");
    expect(createServerClient).toHaveBeenCalledTimes(1);
  });
});

// ---------- guardas estáticas ----------
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const noComments = (text: string) => text.replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");

describe("F47: guardas estáticas do alerta do gateway", () => {
  const observer = noComments(read("src/lib/gateway-backup-observer.ts"));
  const rules = noComments(read("src/lib/gateway-backup-rules.ts"));
  const routeCode = noComments(read("src/app/api/health/gateway-backup/route.ts"));
  const cron = noComments(read("src/app/api/cron/automations/route.ts"));

  it("o observador lê UMA variável de ambiente (o token de leitura) e a regra e a rota não leem nenhuma", () => {
    expect([...observer.matchAll(/process\.env\.(\w+)/g)].map((m) => m[1])).toEqual(["GATEWAY_BACKUP_GH_TOKEN"]);
    expect(rules).not.toMatch(/process\.env/);
    expect(routeCode).not.toMatch(/process\.env/);
  });

  it("só conversa com api.github.com, só por GET, e a rota pública não chama a rede", () => {
    expect([...observer.matchAll(/https?:\/\/[a-z0-9.-]+/gi)].map((m) => m[0])).toEqual(["https://api.github.com"]);
    expect(observer).not.toMatch(/method:\s*["'](POST|PUT|PATCH|DELETE)/i);
    expect(routeCode).not.toMatch(/fetch\(|github/i);
  });

  it("o token só aparece no cabeçalho Authorization e nunca em log, template de erro ou gravação", () => {
    const uses = observer.split("\n").filter((l) => /\btoken\b/.test(l));
    for (const l of uses) expect(l, l).not.toMatch(/console\.|log\(|warnOnce\(|last_error|last_result/);
    expect(observer).not.toMatch(/console\.(log|info)/);
    expect(observer.match(/Authorization:/g)).toHaveLength(1);
  });

  it("só escreve na linha 'gateway_backup' de worker_heartbeats, por upsert, e last_ok_at só entra no caso de sucesso", () => {
    expect(observer).toContain('const WORKER = "gateway_backup"');
    expect(observer).toMatch(/upsert\(\{ worker: WORKER, \.\.\.row \}, \{ onConflict: "worker" \}\)/);
    expect(observer.match(/last_ok_at:/g)).toHaveLength(1);
    expect(observer).not.toMatch(/\.(delete|update|insert)\(/);
  });

  it("o worker chama o observador DEPOIS da conferência do gateway, com catch, e o resultado entra só no batimento", () => {
    expect(cron.indexOf("observeGatewayBackup()")).toBeGreaterThan(cron.indexOf("checkGatewayConnections()"));
    expect(cron).toMatch(/observeGatewayBackup\(\)\.catch\(/);
    expect(cron).toMatch(/Response\.json\(\{ \.\.\.result, email \}\)/); // a resposta da rota não ganhou campo
  });

  it(".env.example traz só o NOME da variável, sem valor, e diz que é só de leitura", () => {
    const env = read(".env.example");
    expect(env).toMatch(/^GATEWAY_BACKUP_GH_TOKEN=$/m);
    expect(env).toMatch(/SÓ DE LEITURA/);
    expect(env).not.toMatch(/github_pat_|ghp_/);
  });

  it("o repositório e a tag são constantes, e o código não traz nenhum token", () => {
    expect(rules).toContain('GATEWAY_BACKUP_REPO = "welbertlucas/naya-gateway-backups"');
    expect(rules).toContain('GATEWAY_BACKUP_TAG = "backups"');
    for (const code of [observer, rules, routeCode]) expect(code).not.toMatch(/github_pat_|ghp_[A-Za-z0-9]|gho_[A-Za-z0-9]/);
  });
});
