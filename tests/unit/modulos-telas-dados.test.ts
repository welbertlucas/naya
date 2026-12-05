// Leitura do resumo diário e do onboarding com a Agenda desligada (banco simulado, sem rede).
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ agendaOn: true, off: false, offKeys: [] as string[], gates: [] as unknown[][] })); // off = Agenda; offKeys = outros módulos
vi.mock("@/lib/module-access-data", () => ({
  moduleAllowed: async (...a: unknown[]) => { h.gates.push(a); return h.agendaOn; },
  isModuleOff: async (...a: unknown[]) => { h.gates.push(a); return a[1] === "agenda" ? h.off : h.offKeys.includes(String(a[1])); },
}));
vi.mock("@/lib/metrics", () => ({
  panelSummary: async () => ({ conversations: 1, booked: 2, new_contacts: 3, ai_only_rate: null }),
  waitingReply: async () => [],
  talkToday: async () => [
    { reason: "insatisfeito", contact_name: "Ana", detail: "", contact_id: "1" },
    { reason: "faltou", contact_name: "Caio", detail: "", contact_id: "3" },
  ],
  brainMaturity: async () => ({ score: 80 }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, neq: () => q,
        maybeSingle: async () => ({ data: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ count: 0, data: [], error: null }).then(ok),
      };
      return q;
    },
  }),
}));

beforeEach(() => { h.agendaOn = true; h.off = false; h.offKeys = []; h.gates = []; });

describe("dailySummary", () => {
  it("com a Agenda ligada traz todos os motivos e agenda = true", async () => {
    const { dailySummary } = await import("@/lib/daily-summary");
    const d = await dailySummary("c1");
    expect(d.agenda).toBe(true);
    expect(d.talk.map((t) => t.reason)).toEqual(["insatisfeito", "faltou"]);
    expect(h.gates).toContainEqual(["c1", "agenda", "summary:daily"]);
  });
  it("com a Agenda desligada tira os motivos da Agenda e marca agenda = false", async () => {
    h.agendaOn = false;
    const { dailySummary } = await import("@/lib/daily-summary");
    const d = await dailySummary("c1");
    expect(d.agenda).toBe(false);
    expect(d.talk.map((t) => t.reason)).toEqual(["insatisfeito"]);
  });
});

describe("getOnboarding", () => {
  const client = { id: "c1", slug: "a", name: "A", cep: null, phone: null, city: null, demo: false } as never;
  it("com a Agenda ligada o passo do agendamento online aparece", async () => {
    const { getOnboarding } = await import("@/lib/onboarding");
    const o = await getOnboarding(client);
    expect(o.steps.map((s) => s.key)).toContain("agendamento");
  });
  it("com a Agenda desligada o passo some e o total diminui em um", async () => {
    const { getOnboarding } = await import("@/lib/onboarding");
    const on = await getOnboarding(client);
    h.off = true;
    const off = await getOnboarding(client);
    expect(off.steps.map((s) => s.key)).not.toContain("agendamento");
    expect(off.total).toBe(on.total - 1);
    expect(off.steps.length).toBe(on.steps.length - 1);
    expect(h.gates).toContainEqual(["c1", "agenda", "ui:onboarding"]);
  });
  it("com Marketing Digital e Satisfação desligados somem o kit da marca e o link de avaliação no Google", async () => {
    const { getOnboarding } = await import("@/lib/onboarding");
    const on = await getOnboarding(client);
    expect(on.steps.map((s) => s.key)).toEqual(expect.arrayContaining(["marca", "google"]));
    h.offKeys = ["marketing", "satisfacao"];
    const off = await getOnboarding(client);
    expect(off.steps.map((s) => s.key)).not.toContain("marca");
    expect(off.steps.map((s) => s.key)).not.toContain("google");
    expect(off.total).toBe(on.total - 2);
    expect(h.gates).toContainEqual(["c1", "marketing", "ui:onboarding"]);
    expect(h.gates).toContainEqual(["c1", "satisfacao", "ui:onboarding"]);
  });
});
