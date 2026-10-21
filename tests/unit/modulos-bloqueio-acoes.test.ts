// Módulo comercial desligado (enforcement = on): as ações da Agenda e a exportação de agendamentos são negadas, mesmo para quem tem a permissão.
import { beforeEach, describe, expect, it, vi } from "vitest";

const CID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const h = vi.hoisted(() => ({ blocked: false, guard: [] as unknown[][], rpcs: [] as string[], inserts: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/data", () => ({
  getUser: async () => ({ id: "u1", user_metadata: {} }), getClientBySlug: async () => ({ id: CID, slug: "empresa", name: "Empresa" }),
  hasPerm: () => true, myPerms: async () => ["*"],
}));
vi.mock("@/lib/core", () => ({ deliverToChannel: async () => ({ ok: true, externalId: "x" }) }));
vi.mock("@/lib/learning", () => ({ learnFromStaff: async () => undefined }));
vi.mock("@/lib/translate", () => ({ translate: async () => null }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/module-access-data", () => ({
  permBlockedByModule: async (...args: unknown[]) => { h.guard.push(args); return h.blocked; },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: (t: string) => {
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, insert: () => { h.inserts.push(t); return q; },
        maybeSingle: async () => ({ data: t === "clients" ? { id: CID, slug: "empresa", name: "Empresa" } : null }),
        single: async () => ({ data: null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok),
      };
      return q;
    },
    rpc: async (name: string) => { h.rpcs.push(name); return { data: name === "my_name" ? "Equipe" : true, error: null }; },
  }),
}));

const MSG = encodeURIComponent("Este módulo não está ativo para a sua empresa. Para ativar, fale com a equipe Naya.");
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ slug: "empresa", ...o })) f.set(k, v); return f; };
const run = async (fn: () => Promise<unknown>) => { try { await fn(); return ""; } catch (e) { return (e as Error).message; } };
beforeEach(() => { h.blocked = false; h.guard = []; h.rpcs = []; h.inserts = []; });

describe("ações da Agenda com o módulo desligado", () => {
  it("criar, remarcar e decidir pedido da IA: negados com o aviso do módulo, sem tocar no banco", async () => {
    h.blocked = true;
    const a = await import("@/app/c/[slug]/actions");
    for (const [name, fn, data] of [
      ["createAppointment", a.createAppointment, { new_contact_name: "Carla", day: "2027-01-10", time: "10:00" }],
      ["changeAppointment", a.changeAppointment, { id: "x", status: "cancelado" }],
      ["confirmPendingAction", a.confirmPendingAction, { id: "p1" }],
      ["rejectPendingAction", a.rejectPendingAction, { id: "p1" }],
    ] as const) {
      h.rpcs = []; h.inserts = [];
      const msg = await run(() => fn(form(data)));
      expect(msg, name).toContain("REDIRECT:/c/empresa/");
      expect(msg, name).toContain(MSG);
      expect(h.rpcs.filter((r) => r !== "has_perm"), name).toEqual([]);
      expect(h.inserts, name).toEqual([]);
    }
    expect(h.guard.every((g) => g[0] === CID && g[1] === "agenda" && g[2] === "action:agenda")).toBe(true);
  });

  it("com o módulo ativo as ações seguem o caminho de sempre (nada de aviso de módulo)", async () => {
    const a = await import("@/app/c/[slug]/actions");
    const msg = await run(() => a.changeAppointment(form({ id: "x", status: "cancelado" })));
    expect(msg).toContain("REDIRECT:/c/empresa/agenda");
    expect(msg).not.toContain(MSG);
    expect(h.rpcs).toContain("change_appointment");
  });

  it("a checagem do módulo vem DEPOIS da permissão do perfil e vale só para o que o módulo governa", async () => {
    const a = await import("@/app/c/[slug]/actions");
    h.blocked = true;
    await run(() => a.changeAppointment(form({ id: "x", status: "cancelado" })));
    expect(h.guard).toHaveLength(1);
  });
});

describe("exportação de agendamentos com o módulo desligado", () => {
  it("403 com o aviso do módulo; com o módulo ativo entrega o porteiro normalmente", async () => {
    const { exportGate } = await import("@/lib/export-access");
    h.blocked = true;
    const denied = await exportGate("empresa", "agenda");
    expect(denied).toBeInstanceOf(Response);
    expect((denied as Response).status).toBe(403);
    expect(await (denied as Response).text()).toBe("Este módulo não está ativo para a sua empresa. Para ativar, fale com a equipe Naya.");
    expect(h.guard.at(-1)).toEqual([CID, "agenda", "export:agenda"]);
    h.blocked = false;
    const ok = await exportGate("empresa", "agenda");
    expect(ok).not.toBeInstanceOf(Response);
    expect((ok as { clientId: string }).clientId).toBe(CID);
  });
});
