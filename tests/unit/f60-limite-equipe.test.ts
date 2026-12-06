// F60: só a equipe Naya muda o limite de envio em massa de um número de WhatsApp por QR; o número tem de ser da empresa do link.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); } }));

let staff = true;
let channel: { id: string; name: string } | null = { id: "ch-qr", name: "Recepção" };
const filters: Record<string, unknown>[] = [];
const upserts: unknown[] = [];
vi.mock("@/lib/data", () => ({ isStaff: async () => staff, getUser: async () => ({ email: "equipe@naya.test" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const f: Record<string, unknown> = { table };
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = (k: string, v: unknown) => { f[k] = v; return c; };
      c.maybeSingle = async () => { filters.push(f); return { data: table === "clients" ? { id: "empresa-a" } : channel, error: null }; };
      c.upsert = async (row: unknown) => { upserts.push(row); return { error: null }; };
      return c;
    },
  }),
}));

const { setBulkLimit } = await import("@/app/painel/empresa/[slug]/whatsapp-qr/actions");
const { parseDailyLimit } = await import("@/lib/bulk-send-rules");
const form = (v: Record<string, string>) => { const fd = new FormData(); for (const [k, x] of Object.entries(v)) fd.set(k, x); return fd; };
const run = async (p: Promise<unknown>) => { try { await p; } catch (e) { return decodeURIComponent(String((e as Error).message)); } return "sem redirect"; };

beforeEach(() => { staff = true; channel = { id: "ch-qr", name: "Recepção" }; filters.length = 0; upserts.length = 0; });

describe("F60: limite do WhatsApp por QR na tela da equipe Naya", () => {
  it("quem não é da equipe Naya não muda", async () => {
    staff = false;
    expect(await run(setBulkLimit("a", form({ canal: "ch-qr", limite: "500" })))).toMatch(/Só a equipe Naya/);
    expect(upserts).toEqual([]);
  });
  it("a equipe muda o limite do número da empresa do link", async () => {
    expect(await run(setBulkLimit("a", form({ canal: "ch-qr", limite: "200" })))).toMatch(/até 200 mensagens/);
    expect(upserts).toEqual([expect.objectContaining({ channel_id: "ch-qr", client_id: "empresa-a", daily_limit: 200, updated_by_name: "equipe@naya.test" })]);
    expect(filters.find((x) => x.table === "channels")).toMatchObject({ client_id: "empresa-a", kind: "whatsapp_gateway" });
  });
  it("número de outra empresa ou valor inválido: não grava", async () => {
    channel = null;
    expect(await run(setBulkLimit("a", form({ canal: "ch-outra", limite: "200" })))).toMatch(/não encontrado/);
    expect(await run(setBulkLimit("a", form({ canal: "ch-qr", limite: "5000" })))).toMatch(/0 a 1000/);
    expect(upserts).toEqual([]);
  });
  it("zero pausa", async () => {
    expect(await run(setBulkLimit("a", form({ canal: "ch-qr", limite: "0" })))).toMatch(/pausado/);
  });
  it("lê o limite digitado", () => {
    expect(parseDailyLimit("150")).toBe(150);
    expect(parseDailyLimit(" 0 ")).toBe(0);
    expect(parseDailyLimit("1001")).toBeNull();
    expect(parseDailyLimit("-1")).toBeNull();
    expect(parseDailyLimit("1.5")).toBeNull();
    expect(parseDailyLimit("")).toBeNull();
  });
});
