// F58: quem NÃO tem a permissão "equipe" (ex.: perfil Recepção) não mexe em usuários, perfis, setores nem convites por nenhuma action da tela de Usuários.
// Todas param antes de gravar, inclusive as que usam a chave do servidor (convite por e-mail e link de senha), onde a RLS não barraria.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); } }));

const writes: string[] = [];
const serverCalls: string[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (fn: string) => ({ data: fn === "has_perm" ? false : fn === "can_manage_owner" ? false : "Recepção" }),
    auth: { getUser: async () => ({ data: { user: { id: "u-recepcao" } } }) },
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      const res = { data: table === "clients" ? { id: "empresa-a", slug: "a", name: "A" } : null, error: null };
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.in = () => chain;
      chain.maybeSingle = async () => res;
      chain.single = async () => res;
      for (const op of ["insert", "update", "delete", "upsert"]) chain[op] = () => { writes.push(`${table}:${op}`); return chain; };
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve(res).then(ok);
      return chain;
    },
  }),
}));
const spy = (name: string) => (..._a: unknown[]) => { serverCalls.push(name); return Promise.resolve({ data: null, error: null }); };
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: spy("rpc"), from: () => { serverCalls.push("from"); return {}; }, auth: { admin: { inviteUserByEmail: spy("invite"), listUsers: spy("list"), generateLink: spy("link") } } }),
}));
vi.mock("@/lib/supabase/implicit", () => ({ createImplicitClient: () => ({ auth: { resetPasswordForEmail: spy("reset"), signInWithOtp: spy("otp") } }) }));
vi.mock("@/lib/email", () => ({ sendEmail: spy("email") }));

const actions = await import("@/app/c/[slug]/configuracoes/usuarios/actions");
const form = () => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ slug: "a", user_id: "u-ana", id: "x", profile: "r-atendente", email: "nova@teste.naya", name: "Nova", department_id: "d1", gateway_alert: "on", preset: "recepcao" })) fd.set(k, v);
  fd.append("perms", "conversas");
  return fd;
};
const message = async (p: Promise<unknown>) => { try { await p; } catch (e) { return decodeURIComponent(String((e as Error).message)); } return "sem redirect"; };

beforeEach(() => { writes.length = 0; serverCalls.length = 0; });

describe("F58: perfil sem a permissão 'equipe'", () => {
  const all = Object.entries(actions).filter(([, f]) => typeof f === "function") as [string, (f: FormData) => Promise<unknown>][];
  it("a tela tem as actions esperadas (nenhuma nova ficou de fora deste teste)", () => {
    expect(all.map(([n]) => n).sort()).toEqual(["addSuggestedProfiles", "createDepartment", "createProfile", "deleteDepartment", "deleteProfile", "disableInvite", "inviteByEmail", "removeUser", "saveProfile", "sendMemberPasswordLink", "setGatewayAlert", "setUserDepartment", "setUserProfile", "updateMember"]);
  });
  for (const [name, fn] of all) {
    it(`${name}: recusa e não grava nada`, async () => {
      expect(await message(fn(form()))).toMatch(/Só o dono do negócio mexe em usuários e permissões/);
      expect(writes).toEqual([]);
      expect(serverCalls).toEqual([]);
    });
  }
});
