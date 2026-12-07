// F66: teto diário de chamadas de vetores do Cérebro por empresa (1.000 por dia, dia de São Paulo). Sem IA real: o modelo de vetores é simulado.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

let usedToday: number | null = 0;
let countError: unknown = null;
const filters: [string, unknown][] = [];
let embedCalls = 0;

vi.mock("ai", () => ({
  embed: async () => { embedCalls++; return { embedding: [0.1], usage: { tokens: 1 } }; },
  embedMany: async ({ values }: { values: string[] }) => { embedCalls++; return { embeddings: values.map(() => [0.1]), usage: { tokens: 1 } }; },
}));
vi.mock("@ai-sdk/google", () => ({ createGoogleGenerativeAI: () => ({ embeddingModel: () => ({}) }) }));

function chain(table: string) {
  const c: Record<string, unknown> = {};
  let head = false;
  c.select = (_cols: string, opts?: { head?: boolean }) => { head = !!opts?.head; return c; };
  c.eq = (k: string, v: unknown) => { if (table === "ai_usage") filters.push([k, v]); return c; };
  c.gte = (k: string, v: unknown) => { filters.push([k, v]); return c; };
  c.is = () => c; c.order = () => c; c.limit = () => c;
  c.insert = async () => ({ error: null });
  c.update = () => c;
  c.then = (ok: (v: unknown) => unknown) => {
    if (table === "ai_usage" && head) return Promise.resolve({ count: usedToday, error: countError }).then(ok);
    if (table === "brain_chunks") return Promise.resolve({ data: [{ id: 1, content: "Horário: 6h às 22h" }], error: null }).then(ok);
    return Promise.resolve({ data: [], error: null }).then(ok);
  };
  return c;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => chain(t), rpc: async () => ({ data: [], error: null }) }) }));

beforeEach(() => { usedToday = 0; countError = null; filters.length = 0; embedCalls = 0; process.env.GOOGLE_EMBEDDING_KEY = "teste"; });

describe("F66: regras do teto", async () => {
  const r = await import("@/lib/embed-quota-rules");
  it("dia de São Paulo começa às 03:00 UTC", () => {
    expect(r.saoPauloDayStart(new Date("2026-12-07T02:59:00Z"))).toBe("2026-12-06T03:00:00.000Z");
    expect(r.saoPauloDayStart(new Date("2026-12-07T03:00:00Z"))).toBe("2026-12-07T03:00:00.000Z");
  });
  it("1.000 por dia", () => {
    expect(r.EMBED_DAILY_CAP).toBe(1000);
    expect(r.embedFits(999)).toBe(true);
    expect(r.embedFits(1000)).toBe(false);
  });
});

describe("F66: vetores respeitam o teto da empresa", async () => {
  const s = await import("@/lib/brain-search");
  it("conta só as chamadas de vetores desta empresa, de hoje", async () => {
    expect(await s.embedAllowed("empresa-a", new Date("2026-12-07T15:00:00Z"))).toBe(true);
    expect(filters).toEqual([["client_id", "empresa-a"], ["task", "embed"], ["created_at", "2026-12-07T03:00:00.000Z"]]);
  });
  it("no teto: não gera vetor dos trechos nem da pergunta (busca segue por palavras)", async () => {
    usedToday = 1000;
    expect(await s.embedPendingChunks("empresa-a")).toBe(0);
    await s.searchBrain("empresa-a", "que horas abre?");
    expect(embedCalls).toBe(0);
  });
  it("leitura do uso com falha conta como fora do teto", async () => {
    usedToday = null; countError = { code: "x" };
    expect(await s.embedAllowed("empresa-a")).toBe(false);
  });
  it("abaixo do teto: gera normalmente", async () => {
    usedToday = 10;
    expect(await s.embedPendingChunks("empresa-a")).toBe(1);
    await s.searchBrain("empresa-a", "que horas abre?");
    expect(embedCalls).toBe(2);
  });
});
