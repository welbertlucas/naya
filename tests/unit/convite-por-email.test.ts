// Link reserva de acesso: só o e-mail cadastrado entra (decisão do dono de 06/12/2026) e o uso passa por use_invite (F65).
import { beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "a".repeat(32);
const h = vi.hoisted(() => ({
  invite: null as Record<string, unknown> | null, used: true, created: [] as Record<string, unknown>[], members: [] as Record<string, unknown>[],
  rpc: [] as string[], me: null as { id: string; email: string; user_metadata: Record<string, unknown> } | null,
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      const q: Record<string, unknown> = {};
      for (const k of ["select", "eq"]) q[k] = () => q;
      q.maybeSingle = async () => ({ data: t === "invites" ? h.invite : null });
      q.insert = async (row: Record<string, unknown>) => { h.members.push(row); return { error: null }; };
      return q;
    },
    rpc: async (fn: string) => { h.rpc.push(fn); return { data: h.used }; },
    auth: { admin: { createUser: async (u: Record<string, unknown>) => { h.created.push(u); return { data: { user: { id: "novo" } }, error: null }; } } },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: h.me } }), signInWithPassword: async () => ({}) } }),
}));
import { acceptInvite, signUpWithInvite } from "@/app/convite/[token]/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const where = (p: Promise<unknown>) => p.then(() => "sem redirect", (e: Error) => e.message);
const valid = { id: "inv-1", client_id: "empresa-A", role_id: "r1", email: "ana@exemplo.com", max_uses: 1, uses: 0, expires_at: null, active: true, clients: { slug: "a" } };

beforeEach(() => { h.invite = { ...valid }; h.used = true; h.created = []; h.members = []; h.rpc = []; h.me = null; });

describe("cadastro pelo link reserva", () => {
  const signup = (email = "ana@exemplo.com") => signUpWithInvite(form({ token: TOKEN, nome: "Ana", email, senha: "12345678", confirmar: "12345678" }));
  it("cria o acesso com o e-mail CADASTRADO, mesmo que outro seja enviado no formulário", async () => {
    expect(await where(signup("intruso@exemplo.com"))).toBe("REDIRECT /c/a");
    expect(h.created[0]).toMatchObject({ email: "ana@exemplo.com" });
    expect(h.members[0]).toMatchObject({ client_id: "empresa-A", email: "ana@exemplo.com" });
    expect(h.rpc).toEqual(["use_invite"]);
  });
  it("link aberto antigo (sem e-mail) não vale", async () => {
    h.invite = { ...valid, email: null };
    expect(await where(signup())).toContain("erro=link");
    expect(h.created).toHaveLength(0);
  });
  it("convite já usado no mesmo instante por outra pessoa (use_invite = false): não entra", async () => {
    h.used = false;
    expect(await where(signup())).toContain("erro=falha");
    expect(h.members).toHaveLength(0);
  });
});

describe("quem já tem login", () => {
  it("com outro e-mail não aceita o convite", async () => {
    h.me = { id: "u2", email: "outra@exemplo.com", user_metadata: {} };
    expect(await where(acceptInvite(form({ token: TOKEN })))).toContain("erro=outro");
    expect(h.members).toHaveLength(0);
  });
  it("com o e-mail cadastrado entra", async () => {
    h.me = { id: "u1", email: "Ana@Exemplo.com", user_metadata: { full_name: "Ana" } };
    expect(await where(acceptInvite(form({ token: TOKEN })))).toBe("REDIRECT /c/a");
    expect(h.members[0]).toMatchObject({ user_id: "u1", client_id: "empresa-A" });
  });
});
