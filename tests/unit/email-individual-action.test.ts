// Action do envio individual: permissão no servidor, contato conferido pela sessão e destinatário nunca vindo do formulário.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const calls: Record<string, unknown>[] = [];
let perm = true, contactVisible = true;
const tests: Record<string, unknown>[] = [];
vi.mock("@/lib/email-individual", () => ({
  sendIndividualEmail: async (i: Record<string, unknown>) => { calls.push(i); return { ok: true }; },
  sendTestEmail: async (i: Record<string, unknown>) => { tests.push(i); return { ok: true }; },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q; q.eq = () => q;
      q.maybeSingle = async () => ({ data: t === "clients" ? { id: "emp1", slug: "studio" } : contactVisible ? { id: "c-1" } : null });
      return q;
    },
    rpc: async (fn: string) => ({ data: fn === "has_perm" ? perm : "Juliana" }),
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
  }),
}));

const { sendIndividual, sendTest } = await import("@/app/c/[slug]/campanhas/email-marketing/individual/actions");
const form = (extra: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ slug: "studio", contact_id: "c-1", template_id: "t1", subject: "A", body: "B", request_id: "r", ...extra })) f.set(k, v);
  return f;
};
beforeEach(() => { tests.length = 0; calls.length = 0; perm = true; contactVisible = true; });

describe("sendIndividual (action)", () => {
  it("sem permissão de E-mail Marketing: nada é disparado", async () => {
    perm = false;
    expect(await sendIndividual(null, form())).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });
  it("contato que a sessão não enxerga (outra empresa): nada é disparado", async () => {
    contactVisible = false;
    expect(await sendIndividual(null, form())).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });
  it("destinatário e empresa não vêm do formulário: campos extras são ignorados", async () => {
    const r = await sendIndividual(null, form({ to: "invasor@x.com", email: "invasor@x.com", client_id: "emp-outra" }));
    expect(r).toMatchObject({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ clientId: "emp1", contactId: "c-1", user: { id: "u1", name: "Juliana" } });
    expect(JSON.stringify(calls[0])).not.toMatch(/invasor|emp-outra/);
  });
});

describe("sendTest (action)", () => {
  const tform = (extra: Record<string, string> = {}) => form({ to: "dono@x.com", reference_id: "c-1", ...extra });
  it("sem permissão: nada é enviado", async () => {
    perm = false;
    expect(await sendTest(null, tform())).toMatchObject({ ok: false });
    expect(tests).toHaveLength(0);
  });
  it("contato de referência que a sessão não enxerga (outra empresa): nada é enviado", async () => {
    contactVisible = false;
    expect(await sendTest(null, tform())).toMatchObject({ ok: false });
    expect(tests).toHaveLength(0);
  });
  it("a empresa vem da sessão e o destinatário é o digitado", async () => {
    expect(await sendTest(null, tform({ client_id: "emp-outra" }))).toMatchObject({ ok: true });
    expect(tests[0]).toMatchObject({ clientId: "emp1", to: "dono@x.com", referenceContactId: "c-1" });
    expect(JSON.stringify(tests[0])).not.toContain("emp-outra");
  });
});
