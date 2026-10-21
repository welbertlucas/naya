// Agenda como módulo: com o módulo desligado (enforcement 'on') o agendamento online e o link da IA ficam indisponíveis.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ gate: true as boolean | null, gateCalls: [] as Record<string, unknown>[], gateThrows: false }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (_fn: string, args: Record<string, unknown>) => { if (h.gateThrows) throw new Error("rede"); h.gateCalls.push(args); return { data: h.gate, error: null }; },
    from: (table: string) => {
      const tables: Record<string, unknown> = {
        clients: { id: "c1", slug: "a", name: "A", phone: null },
        client_settings: { booking_enabled: true, booking_days: [1, 2, 3, 4, 5], booking_open: "09:00:00", booking_close: "18:00:00", booking_step: 60, booking_notice_hours: 0, booking_max_days: 30 },
      };
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "in", "lt", "gt", "gte", "order"]) chain[m] = () => chain;
      chain.maybeSingle = async () => ({ data: tables[table] ?? null });
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [] });
      return chain;
    },
  }),
}));
import { bookingConfig } from "@/lib/booking";

beforeEach(() => { h.gate = true; h.gateCalls = []; h.gateThrows = false; });

describe("bookingConfig e o módulo Agenda", () => {
  it("módulo permitido: o agendamento online continua como está configurado", async () => {
    const cfg = await bookingConfig("a");
    expect(cfg?.settings.enabled).toBe(true);
    expect(h.gateCalls).toEqual([{ target: "c1", key: "agenda", context: "booking:config" }]);
  });
  it("módulo bloqueado: o agendamento online fica indisponível, mesmo com booking_enabled ligado (a página mostra 'indisponível')", async () => {
    h.gate = false;
    expect((await bookingConfig("a"))?.settings.enabled).toBe(false);
  });
  it("não consegue decidir (erro de rede/banco): não derruba o agendamento", async () => {
    h.gateThrows = true;
    expect((await bookingConfig("a"))?.settings.enabled).toBe(true);
  });
});

describe("link de agendamento oferecido pela IA", () => {
  it("só com o agendamento online ligado, o módulo permitido e o endereço do site configurado", async () => {
    vi.doMock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
    const { bookingUrlFor } = await import("@/lib/reply-data");
    expect(bookingUrlFor(true, true, "https://app.exemplo", "a")).toBe("https://app.exemplo/agendar/a");
    expect(bookingUrlFor(true, false, "https://app.exemplo", "a")).toBeNull();
    expect(bookingUrlFor(false, true, "https://app.exemplo", "a")).toBeNull();
    expect(bookingUrlFor(undefined, true, "https://app.exemplo", "a")).toBeNull();
    expect(bookingUrlFor(true, true, "", "a")).toBeNull();
  });
});
