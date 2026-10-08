// F07-A: /api/health/db para o monitor externo. Resposta mínima, cache e limite por IP em memória, rota pública (o proxy não toca na sessão).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CACHE_MS, PING_TIMEOUT_MS, RATE_MAX, RATE_WINDOW_MS, clientIp, createHealthChecker } from "@/lib/health-db";

function checker(ping: () => Promise<boolean>, log: (m: string) => void = () => undefined) {
  let t = 1_000_000;
  const c = createHealthChecker({ ping, now: () => t, log });
  return { c, advance: (ms: number) => { t += ms; } };
}

describe("F07-A: verificação de saúde do banco", () => {
  it("banco saudável: 200 e { ok: true, db: 'ok' }", async () => {
    const { c } = checker(async () => true);
    expect(await c.check("1.1.1.1")).toEqual({ status: 200, body: { ok: true, db: "ok" } });
  });

  it("falha do Supabase: 503, { ok: false, db: 'error' }, sem detalhe interno na resposta (o detalhe vai só para o log do servidor)", async () => {
    const log = vi.fn();
    const { c } = checker(async () => { throw new Error("connection refused to db.abcdefgh.supabase.co: password authentication failed for user postgres"); }, log);
    const r = await c.check("1.1.1.1");
    expect(r).toEqual({ status: 503, body: { ok: false, db: "error" } });
    const text = JSON.stringify(r);
    for (const leak of ["supabase", "postgres", "password", "connection", "refused", "abcdefgh"]) expect(text, leak).not.toContain(leak);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain("connection refused"); // só no log do servidor
  });

  it("consulta que devolve outra coisa que não o esperado também é falha", async () => {
    const { c } = checker(async () => false);
    expect((await c.check("1.1.1.1")).status).toBe(503);
  });

  it("consulta que trava vira 503 depois do tempo limite, em vez de pendurar o monitor", async () => {
    vi.useFakeTimers();
    try {
      const c = createHealthChecker({ ping: () => new Promise<boolean>(() => undefined) });
      const pending = c.check("1.1.1.1");
      await vi.advanceTimersByTimeAsync(PING_TIMEOUT_MS + 10);
      expect((await pending).status).toBe(503);
    } finally { vi.useRealTimers(); }
  });

  it("cache: chamadas dentro da janela não voltam ao banco; passada a janela, consulta de novo", async () => {
    const ping = vi.fn(async () => true);
    const { c, advance } = checker(ping);
    await c.check("1.1.1.1"); await c.check("2.2.2.2"); await c.check("1.1.1.1");
    expect(ping).toHaveBeenCalledTimes(1); // IPs diferentes também dividem o cache (ele é do banco, não do IP)
    advance(CACHE_MS - 1);
    await c.check("1.1.1.1");
    expect(ping).toHaveBeenCalledTimes(1);
    advance(2); // expirou
    await c.check("1.1.1.1");
    expect(ping).toHaveBeenCalledTimes(2);
  });

  it("a janela do cache fica entre 30 e 60 segundos", () => {
    expect(CACHE_MS).toBeGreaterThanOrEqual(30_000);
    expect(CACHE_MS).toBeLessThanOrEqual(60_000);
  });

  it("cache também guarda a falha (e volta a consultar depois da janela, então a recuperação aparece)", async () => {
    let up = false;
    const ping = vi.fn(async () => up);
    const { c, advance } = checker(ping);
    expect((await c.check("1.1.1.1")).status).toBe(503);
    up = true;
    expect((await c.check("1.1.1.1")).status).toBe(503); // ainda dentro da janela
    advance(CACHE_MS + 1);
    expect((await c.check("1.1.1.1")).status).toBe(200);
    expect(ping).toHaveBeenCalledTimes(2);
  });

  it("chamadas simultâneas dividem uma consulta só", async () => {
    let release: (v: boolean) => void = () => undefined;
    const ping = vi.fn(() => new Promise<boolean>((res) => { release = res; }));
    const { c } = checker(ping);
    const all = Promise.all([c.check("1.1.1.1"), c.check("2.2.2.2"), c.check("3.3.3.3")]);
    await Promise.resolve();
    release(true);
    expect((await all).map((r) => r.status)).toEqual([200, 200, 200]);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it("limite por IP: passou de RATE_MAX na janela, 429 com Retry-After; a janela renova; IPs diferentes são separados", async () => {
    const { c, advance } = checker(async () => true);
    for (let i = 0; i < RATE_MAX; i++) expect((await c.check("9.9.9.9")).status).toBe(200);
    const blocked = await c.check("9.9.9.9");
    expect(blocked).toMatchObject({ status: 429, body: { ok: false } });
    expect(blocked.retryAfter).toBeGreaterThan(0);
    expect(blocked.retryAfter).toBeLessThanOrEqual(RATE_WINDOW_MS / 1000);
    expect(JSON.stringify(blocked.body)).toBe('{"ok":false}'); // sem informação interna
    expect((await c.check("8.8.8.8")).status).toBe(200); // outro IP não é afetado
    advance(RATE_WINDOW_MS + 1);
    expect((await c.check("9.9.9.9")).status).toBe(200);
  });

  it("um monitor externo a cada 5 minutos nunca chega perto do limite", async () => {
    const { c, advance } = checker(async () => true);
    for (let i = 0; i < 50; i++) { expect((await c.check("5.5.5.5")).status).toBe(200); advance(5 * 60_000); }
  });

  it("o limitador não cresce sem fim: muitos IPs diferentes ficam dentro do teto", async () => {
    const { c } = checker(async () => true);
    for (let i = 0; i < 2000; i++) await c.check(`10.0.${Math.floor(i / 250)}.${i % 250}`);
    expect((await c.check("10.99.99.99")).status).toBe(200);
  });
});

describe("F07-A: IP do cliente (cabeçalhos da Vercel)", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it("prefere x-vercel-forwarded-for, depois x-real-ip, depois o primeiro de x-forwarded-for", () => {
    expect(clientIp(h({ "x-vercel-forwarded-for": "1.1.1.1", "x-real-ip": "2.2.2.2", "x-forwarded-for": "3.3.3.3" }))).toBe("1.1.1.1");
    expect(clientIp(h({ "x-real-ip": "2.2.2.2", "x-forwarded-for": "3.3.3.3" }))).toBe("2.2.2.2");
    expect(clientIp(h({ "x-forwarded-for": "3.3.3.3, 4.4.4.4, 5.5.5.5" }))).toBe("3.3.3.3");
  });
  it("sem cabeçalho nenhum cai num balde só e nunca lança; o valor é cortado em 64 caracteres", () => {
    expect(clientIp(h({}))).toBe("desconhecido");
    expect(clientIp(h({ "x-forwarded-for": "x".repeat(300) }))).toHaveLength(64);
  });
});

describe("F07-A: a rota GET /api/health/db", () => {
  beforeEach(() => { vi.resetModules(); vi.doUnmock("@/lib/supabase/admin"); });

  async function route(rpc: (name: string, args: unknown) => Promise<{ data: unknown; error: { message: string } | null }>) {
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
    return await import("@/app/api/health/db/route");
  }
  const req = (headers: Record<string, string> = {}) => new Request("https://app.exemplo/api/health/db", { headers });
  const SAMPLE = "00000000-0000-4000-8000-000000000000";

  it("saudável: 200, JSON mínimo, sem cache de CDN; consulta a função pura, nunca uma tabela de negócio", async () => {
    const rpc = vi.fn(async () => ({ data: SAMPLE, error: null }));
    const { GET } = await route(rpc);
    const res = await GET(req({ "x-forwarded-for": "7.7.7.7" })); // sem cookie, sem Authorization: não exige login
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, db: "ok" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(rpc).toHaveBeenCalledWith("try_uuid", { v: SAMPLE });
  });

  it("erro do banco: 503 sem nenhum detalhe e sem Retry-After", async () => {
    const { GET } = await route(async () => ({ data: null, error: { message: 'relation "contacts" does not exist at db.projeto.supabase.co' } }));
    const res = await GET(req({ "x-forwarded-for": "7.7.7.7" }));
    const body = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(body)).toEqual({ ok: false, db: "error" });
    for (const leak of ["contacts", "relation", "supabase", "projeto"]) expect(body).not.toContain(leak);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("retry-after")).toBeNull();
  });

  it("resposta com valor inesperado não conta como saudável", async () => {
    const { GET } = await route(async () => ({ data: null, error: null }));
    expect((await GET(req({ "x-forwarded-for": "7.7.7.7" }))).status).toBe(503);
  });

  it("limite por IP na rota: 429 com Retry-After e corpo mínimo; outro IP segue normal", async () => {
    const rpc = vi.fn(async () => ({ data: SAMPLE, error: null }));
    const { GET } = await route(rpc);
    for (let i = 0; i < RATE_MAX; i++) expect((await GET(req({ "x-forwarded-for": "6.6.6.6" }))).status).toBe(200);
    const res = await GET(req({ "x-forwarded-for": "6.6.6.6" }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ ok: false });
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await GET(req({ "x-forwarded-for": "6.6.6.7" }))).status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1); // o cache serviu todas as outras
  });

  it("a resposta nunca carrega dado pessoal nem de empresa: só as chaves ok e db", async () => {
    const { GET } = await route(async () => ({ data: SAMPLE, error: null }));
    const body = await (await GET(req({ "x-forwarded-for": "7.7.7.7" }))).json();
    expect(Object.keys(body).sort()).toEqual(["db", "ok"]);
  });

  it("não quebra a rota /api/health existente", async () => {
    const mod = await import("@/app/api/health/route");
    const res = mod.GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe("F07-A: proxy deixa a rota pública e sem trabalho de sessão", () => {
  const createServerClient = vi.fn();
  beforeEach(() => {
    vi.resetModules();
    createServerClient.mockReset();
    createServerClient.mockReturnValue({ auth: { getClaims: async () => ({ data: null }) } }); // visitante sem sessão
    vi.doMock("@supabase/ssr", () => ({ createServerClient }));
  });
  const call = async (path: string) => {
    const { proxy } = await import("@/proxy");
    return proxy(new NextRequest(`https://app.exemplo${path}`));
  };

  it("/api/health/db passa sem login e não monta o cliente do Supabase nem chama getClaims", async () => {
    const res = await call("/api/health/db");
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it("só o caminho exato é dispensado: variações e subcaminhos seguem a regra normal do proxy", async () => {
    const res = await call("/api/health/db/outra-coisa");
    expect(createServerClient).toHaveBeenCalled(); // passou pelo fluxo normal
    expect(res.headers.get("location")).toBeNull(); // continua público pelo prefixo /api/health, como antes
  });

  it("/api/health segue público como sempre", async () => {
    const res = await call("/api/health");
    expect(res.headers.get("location")).toBeNull();
  });

  it("as demais rotas continuam protegidas: sem sessão, /c/... vai para o login", async () => {
    const res = await call("/c/empresa/conversas");
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });
});

describe("F07-A: sem integração externa nem variável nova", () => {
  it("a rota e a biblioteca não leem variável de ambiente, não importam SDK de monitor e não tocam tabela de negócio", () => {
    for (const file of ["src/app/api/health/db/route.ts", "src/lib/health-db.ts"]) {
      const code = readFileSync(join(process.cwd(), file), "utf8").replace(/\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/process\.env/);
      expect(code, file).not.toMatch(/uptimerobot|healthchecks|hc-ping/i);
      expect(code, file).not.toMatch(/\.from\(/);
      expect(code, file).not.toMatch(/fetch\(/);
    }
  });
});
