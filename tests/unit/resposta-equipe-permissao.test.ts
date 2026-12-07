// Responder ao cliente final exige a permissão "conversas". O envio usa o cliente de serviço (sem RLS), então a checagem
// tem de estar na própria action: quem não tem a permissão não grava, não envia e não ensina o Cérebro.
import { beforeEach, describe, expect, it, vi } from "vitest";

const CID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const h = vi.hoisted(() => ({ perm: false, perms: [] as string[], inserts: [] as string[], updates: [] as string[], delivered: 0 }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/data", () => ({
  getUser: async () => ({ id: "u1", user_metadata: {} }), getClientBySlug: async () => ({ id: CID, slug: "empresa", name: "Empresa", demo: false }),
  hasPerm: async () => true, myPerms: async () => ["*"],
}));
vi.mock("@/lib/core", () => ({ deliverToChannel: async () => { h.delivered++; return { ok: true, externalId: "x" }; } }));
vi.mock("@/lib/learning", () => ({ learnFromStaff: async () => undefined }));
vi.mock("@/lib/translate", () => ({ translate: async () => null }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => {
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, insert: () => { h.inserts.push(t); return q; }, update: () => { h.updates.push(t); return q; },
        maybeSingle: async () => ({ data: t === "conversations" ? { id: "cv", channel_id: "ch-wa", status: "ia" } : t === "channels" ? { kind: "whatsapp" } : null }),
        single: async () => ({ data: { id: 1 }, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok),
      };
      return q;
    },
    storage: { from: () => ({ download: async () => ({ data: new Blob([new Uint8Array([1, 2])]) }) }) },
    rpc: async (name: string, args: { perm?: string }) => {
      if (name === "has_perm") { h.perms.push(String(args.perm)); return { data: h.perm }; }
      return { data: "Equipe" };
    },
  }),
}));

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
beforeEach(() => { h.perm = false; h.perms = []; h.inserts = []; h.updates = []; h.delivered = 0; });

describe("replyAsStaff: permissão de Conversas", () => {
  it("sem a permissão, nada é gravado nem enviado ao cliente", async () => {
    const { replyAsStaff } = await import("@/app/c/[slug]/actions");
    await replyAsStaff("empresa", "cv", form({ body: "oi" }));
    expect(h.perms).toEqual(["conversas"]);
    expect(h.inserts).toEqual([]); expect(h.updates).toEqual([]); expect(h.delivered).toBe(0);
  });
  it("com a permissão, grava e envia como antes", async () => {
    h.perm = true;
    const { replyAsStaff } = await import("@/app/c/[slug]/actions");
    await replyAsStaff("empresa", "cv", form({ body: "oi" }));
    expect(h.inserts).toContain("messages"); expect(h.delivered).toBe(1);
  });
  it("resposta vazia continua sendo ignorada antes de qualquer consulta", async () => {
    const { replyAsStaff } = await import("@/app/c/[slug]/actions");
    await replyAsStaff("empresa", "cv", form({ body: "   " }));
    expect(h.perms).toEqual([]); expect(h.delivered).toBe(0);
  });
});

// F67: o áudio gravado pela equipe também sai pelo canal com o cliente de serviço; antes só a regra do banco segurava.
describe("sendStaffAudio: permissão de Conversas", () => {
  const path = `${CID}/cv/a1.webm`;
  it("sem a permissão, recusa antes de gravar ou enviar", async () => {
    const { sendStaffAudio } = await import("@/app/c/[slug]/actions");
    expect(await sendStaffAudio("empresa", "cv", path, 5)).toEqual({ ok: false, error: "Sem permissão para responder conversas." });
    expect(h.perms).toEqual(["conversas"]);
    expect(h.inserts).toEqual([]); expect(h.updates).toEqual([]); expect(h.delivered).toBe(0);
  });
  it("arquivo de outra pasta é recusado antes de qualquer consulta", async () => {
    const { sendStaffAudio } = await import("@/app/c/[slug]/actions");
    expect((await sendStaffAudio("empresa", "cv", "outra-empresa/cv/a1.webm", 5)).ok).toBe(false);
    expect(h.perms).toEqual([]);
  });
  it("com a permissão, grava e envia como antes", async () => {
    h.perm = true;
    const { sendStaffAudio } = await import("@/app/c/[slug]/actions");
    expect(await sendStaffAudio("empresa", "cv", path, 5)).toEqual({ ok: true });
    expect(h.inserts).toContain("messages"); expect(h.delivered).toBe(1);
  });
});
