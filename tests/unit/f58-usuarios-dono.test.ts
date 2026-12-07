// F58: na tela de Usuários, quem tem "equipe" sem ser dono não dá, não tira, não convida e não remove o perfil de Dono.
// O banco também trava (tests/integration/f58-perfil-dono.test.ts); aqui a action para antes, com a mensagem clara,
// inclusive no convite por e-mail de quem já tem login, que grava com a chave do servidor (onde o gatilho não barra).
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); } }));

type Op = { table: string; op: string; payload?: unknown };
const ops: Op[] = [];
const adminOps: Op[] = [];
let isOwner = false;
const ROLES: Record<string, { id: string; is_owner: boolean }> = { "r-dono": { id: "r-dono", is_owner: true }, "r-atendente": { id: "r-atendente", is_owner: false } };
const MEMBER_ROLE: Record<string, string> = { "u-dono": "r-dono", "u-ana": "r-atendente" };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (fn: string) => ({ data: fn === "has_perm" ? true : fn === "can_manage_owner" ? isOwner : "Gestor" }),
    auth: { getUser: async () => ({ data: { user: { id: "u-gestor" } } }) },
    from: (table: string) => {
      const op: Op = { table, op: "select" };
      const f: Record<string, unknown> = {};
      const chain: Record<string, unknown> = {};
      const result = () => {
        if (table === "clients") return { id: "empresa-a", slug: "a" };
        if (table === "roles") return ROLES[String(f.id)] ?? null;
        if (table === "members") { const r = MEMBER_ROLE[String(f.user_id)]; return r ? { roles: { is_owner: ROLES[r].is_owner } } : null; }
        if (table === "invites") return { token: "t".repeat(32) };
        return null;
      };
      const finish = () => { ops.push(op); return { data: result(), error: null }; };
      chain.select = () => chain;
      chain.eq = (c: string, v: unknown) => { f[c] = v; return chain; };
      chain.maybeSingle = async () => finish();
      chain.single = async () => finish();
      chain.insert = (payload: unknown) => { op.op = "insert"; op.payload = payload; return chain; };
      chain.update = (payload: unknown) => { op.op = "update"; op.payload = payload; return chain; };
      chain.delete = () => { op.op = "delete"; return chain; };
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve(finish()).then(ok);
      return chain;
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (fn: string, args: { p_email: string }) => ({ data: fn === "auth_user_id_by_email" && args.p_email === "ja@teste.naya" ? "u-existente" : null, error: null }), // F65: busca direta
    auth: { admin: { listUsers: async () => ({ data: { users: [{ id: "u-existente", email: "ja@teste.naya" }] } }), inviteUserByEmail: async () => ({ data: null, error: { message: "x" } }) } },
    from: (table: string) => ({ insert: async (payload: unknown) => { adminOps.push({ table, op: "insert", payload }); return { error: null }; } }),
  }),
}));
vi.mock("@/lib/email", () => ({ sendEmail: async () => ({ ok: true, id: "x" }) }));
vi.mock("@/lib/supabase/implicit", () => ({ createImplicitClient: () => ({}) }));

const actions = await import("@/app/c/[slug]/configuracoes/usuarios/actions");
const form = (v: Record<string, string>) => { const fd = new FormData(); fd.set("slug", "a"); for (const [k, x] of Object.entries(v)) fd.set(k, x); return fd; };
const message = async (p: Promise<unknown>) => { try { await p; } catch (e) { return decodeURIComponent(String((e as Error).message)); } return "sem redirect"; };
const writes = () => ops.filter((o) => o.op !== "select");

beforeEach(() => { ops.length = 0; adminOps.length = 0; isOwner = false; });

describe("F58: quem tem 'equipe' sem ser dono", () => {
  it("não dá o perfil de Dono a ninguém", async () => {
    expect(await message(actions.setUserProfile(form({ user_id: "u-ana", profile: "r-dono" })))).toMatch(/Só o dono da empresa/);
    expect(writes()).toEqual([]);
  });
  it("não rebaixa o dono", async () => {
    expect(await message(actions.setUserProfile(form({ user_id: "u-dono", profile: "r-atendente" })))).toMatch(/Só o dono da empresa/);
    expect(writes()).toEqual([]);
  });
  it("não remove o dono", async () => {
    expect(await message(actions.removeUser(form({ user_id: "u-dono" })))).toMatch(/Só o dono da empresa pode remover um dono/);
    expect(writes()).toEqual([]);
  });
  it("não cadastra como Dono (inclusive quem já tem login, gravado com a chave do servidor); link de convite aberto não existe mais", async () => {
    expect(await message(actions.inviteByEmail(form({ email: "ja@teste.naya", name: "Ja", profile: "r-dono" })))).toMatch(/Só o dono da empresa/);
    expect(adminOps).toEqual([]);
    expect("createInvite" in actions).toBe(false);
    expect(writes()).toEqual([]);
  });
  it("continua trocando perfis comuns e removendo quem não é dono", async () => {
    expect(await message(actions.setUserProfile(form({ user_id: "u-ana", profile: "r-atendente" })))).toMatch(/Perfil do usuário atualizado/);
    expect(await message(actions.removeUser(form({ user_id: "u-ana" })))).toMatch(/Acesso removido/);
  });
});

describe("F58: o dono", () => {
  it("dá o perfil de Dono e convida como Dono", async () => {
    isOwner = true;
    expect(await message(actions.setUserProfile(form({ user_id: "u-ana", profile: "r-dono" })))).toMatch(/Perfil do usuário atualizado/);
    expect(await message(actions.inviteByEmail(form({ email: "ja@teste.naya", name: "Ja", profile: "r-dono" })))).toMatch(/Acesso enviado para ja@teste.naya/); // F65: mesma mensagem com ou sem login
    expect(adminOps).toHaveLength(1);
  });
});
