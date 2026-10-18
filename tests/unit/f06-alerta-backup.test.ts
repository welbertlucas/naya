// F06: alerta de backup parado. O workflow Backup grava o batimento ('backup' em worker_heartbeats) e /api/health/backup diz ao monitor externo
// se o último backup bem-sucedido tem menos de 36 h. A tabela e os privilégios são provados em tests/integration/f07b-worker-heartbeat.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKUP_STALE_MS, backupIsHealthy } from "@/lib/backup-health-rules";
import { CACHE_MS, RATE_MAX } from "@/lib/health-db";

const NOW = Date.parse("2026-10-18T12:00:00.000Z");
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe("F06: regra do batimento do backup", () => {
  it("a tolerância é de 36 horas", () => {
    expect(BACKUP_STALE_MS).toBe(36 * HOUR);
  });
  it("backup recente: em dia", () => {
    expect(backupIsHealthy({ last_ok_at: ago(HOUR) }, NOW)).toBe(true);
  });
  it("execução diária atrasada pelo agendador do GitHub (~26,5 h entre dois backups, o pior caso observado) ainda está em dia", () => {
    expect(backupIsHealthy({ last_ok_at: ago(26.5 * HOUR) }, NOW)).toBe(true);
  });
  it("no limite de 36 h ainda está em dia; um milissegundo depois, não", () => {
    expect(backupIsHealthy({ last_ok_at: ago(36 * HOUR) }, NOW)).toBe(true);
    expect(backupIsHealthy({ last_ok_at: ago(36 * HOUR + 1) }, NOW)).toBe(false);
  });
  it("sem linha, sem data ou com data ilegível: falha (nunca 'em dia' por omissão)", () => {
    expect(backupIsHealthy(null, NOW)).toBe(false);
    expect(backupIsHealthy({ last_ok_at: null }, NOW)).toBe(false);
    expect(backupIsHealthy({ last_ok_at: "isto-nao-e-data" }, NOW)).toBe(false);
  });
});

type State = { row: { last_ok_at: string | null } | null; error?: boolean; calls: string[]; filters: string[] };
function fakeAdmin(state: State) {
  return {
    from(table: string) {
      if (table !== "worker_heartbeats") throw new Error(`tabela inesperada: ${table}`);
      return {
        select: (cols: string) => {
          state.filters.push(`select ${cols}`);
          return {
            eq: (c: string, v: string) => {
              state.filters.push(`${c}=${v}`);
              return { maybeSingle: async () => { state.calls.push("lê batimento"); return { data: state.row, error: state.error ? { message: "erro interno do banco" } : null }; } };
            },
          };
        },
      };
    },
  };
}
const newState = (over: Partial<State> = {}): State => ({ row: { last_ok_at: ago(2 * HOUR) }, calls: [], filters: [], ...over });

describe("F06: GET /api/health/backup", () => {
  beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); vi.doUnmock("@/lib/supabase/admin"); });
  async function route(state: State) {
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeAdmin(state) }));
    return await import("@/app/api/health/backup/route");
  }
  const req = (ip = "7.7.7.7") => new Request("https://app.exemplo/api/health/backup", { headers: { "x-forwarded-for": ip } });

  it("backup em dia: 200 {ok:true,backup:'ok'}, sem cookie nem login, sem cache de CDN", async () => {
    const { GET } = await route(newState());
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, backup: "ok" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("lê só a linha 'backup' e só a coluna last_ok_at", async () => {
    const st = newState();
    const { GET } = await route(st);
    await GET(req());
    expect(st.filters).toEqual(["select last_ok_at", "worker=backup"]);
  });

  it.each([
    ["backup velho (mais de 36 h)", { row: { last_ok_at: ago(40 * HOUR) } }],
    ["sem linha de batimento (workflow nunca gravou)", { row: null }],
    ["data vazia", { row: { last_ok_at: null } }],
    ["erro ao ler o batimento", { error: true }],
  ] as [string, Partial<State>][])("%s: 503 {ok:false,backup:'error'} sem detalhe nenhum", async (_n, over) => {
    const { GET } = await route(newState(over));
    const res = await GET(req());
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ ok: false, backup: "error" });
    for (const leak of ["erro interno", "last_", "heartbeat", "worker", "2026", "dump", ".age"]) expect(text).not.toContain(leak);
  });

  it("cache de 45 s: segunda chamada não volta ao banco; passada a janela, volta", async () => {
    const st = newState();
    const { GET } = await route(st);
    await GET(req("1.1.1.1")); await GET(req("2.2.2.2"));
    expect(st.calls).toHaveLength(1);
    vi.setSystemTime(NOW + CACHE_MS + 1);
    await GET(req("1.1.1.1"));
    expect(st.calls).toHaveLength(2);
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

  it("a rota e a regra não leem variável de ambiente, não fazem chamada de saída e não tocam tabela de negócio", () => {
    for (const file of ["src/app/api/health/backup/route.ts", "src/lib/backup-health-rules.ts"]) {
      const code = readFileSync(join(process.cwd(), file), "utf8").replace(/\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/process\.env/);
      expect(code, file).not.toMatch(/fetch\(|github|uptimerobot|healthchecks/i);
      expect(code, file).not.toMatch(/\.from\("(contacts|messages|conversations|clients|secrets)"\)/);
    }
  });
});

describe("F06: proxy", () => {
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

  it("/api/health/backup passa sem login e sem montar o cliente de sessão; as outras rotas de saúde continuam iguais", async () => {
    for (const path of ["/api/health/backup", "/api/health/worker", "/api/health/db"]) {
      const res = await call(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("location"), path).toBeNull();
    }
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it("só o caminho exato é dispensado: subcaminhos seguem a regra normal", async () => {
    await call("/api/health/backup/outra");
    expect(createServerClient).toHaveBeenCalledTimes(1);
  });
});

describe("F06: workflow Backup grava o batimento sem arriscar o backup", () => {
  const yml = readFileSync(join(process.cwd(), ".github/workflows/backup.yml"), "utf8");
  const step = yml.slice(yml.indexOf("- name: Registrar o batimento do backup"));

  it("o passo vem DEPOIS do dump e do upload (só roda se os dois deram certo) e não pode derrubar o backup", () => {
    expect(yml.indexOf("Gerar dump cifrado")).toBeGreaterThan(-1);
    expect(yml.indexOf("actions/upload-artifact")).toBeGreaterThan(yml.indexOf("Gerar dump cifrado"));
    expect(yml.indexOf("Registrar o batimento do backup")).toBeGreaterThan(yml.indexOf("actions/upload-artifact"));
    expect(step).toMatch(/continue-on-error:\s*true/);
    expect(step).not.toMatch(/\bif:\s*(always|failure)\(\)/);
  });

  it("usa só a BACKUP_DATABASE_URL que o dump já usa (nenhum secret novo) e nunca imprime a URL", () => {
    const secrets = [...yml.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]);
    expect(new Set(secrets)).toEqual(new Set(["BACKUP_DATABASE_URL", "BACKUP_AGE_RECIPIENT"]));
    expect(step).not.toMatch(/echo[^\n]*(DATABASE_URL|\$BACKUP)/);
    expect(step).not.toMatch(/set -x|--echo-all|--echo-queries/);
  });

  it("só toca a linha 'backup' de worker_heartbeats, por upsert, sem apagar nem alterar outras linhas", () => {
    const sql = step.match(/-c "([^"]+)"/)?.[1] ?? "";
    expect(sql).toMatch(/^insert into public\.worker_heartbeats/);
    expect(sql).toContain("values ('backup', now(), now(), now())");
    expect(sql).toMatch(/on conflict \(worker\) do update/);
    expect(sql).not.toMatch(/\b(delete|truncate|drop|alter)\b/i);
    expect(sql).not.toMatch(/\bwhere\b/i);
  });

  it("o agendamento e as demais etapas do backup não mudaram", () => {
    expect(yml).toContain('cron: "17 6 * * *"');
    expect(yml).toContain("retention-days: 30");
    expect(yml).toContain('scripts/backup.sh "naya-$(date -u +%Y%m%dT%H%M%SZ).dump.age"');
  });
});
