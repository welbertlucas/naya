// F67: gerar relatório e organizar ata com a IA gastam recurso (relatório gravado pelo servidor; IA paga pela empresa). Sem a permissão
// "relatorios", as actions recusam antes de gerar, chamar a IA ou gravar.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT:${u}`); } }));

const h = vi.hoisted(() => ({ calls: [] as string[], writes: [] as string[] }));
vi.mock("@/lib/report-store", () => ({ createReport: async () => { h.calls.push("createReport"); return { id: "r1" }; } }));
vi.mock("@/lib/reply-data", () => ({ aiRuntime: async () => { h.calls.push("aiRuntime"); return { chain: [{}], underBudget: true }; } }));
vi.mock("@/lib/ai", () => ({ chat: async () => { h.calls.push("chat"); return { ok: true, text: "ata" }; } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (fn: string) => ({ data: fn === "has_perm" ? false : "Equipe" }),
    from: (t: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q; q.eq = () => q;
      q.maybeSingle = async () => ({ data: t === "clients" ? { id: "empresa-a", slug: "a", name: "A" } : null });
      for (const op of ["insert", "update", "delete"]) q[op] = () => { h.writes.push(`${t}:${op}`); return q; };
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok);
      return q;
    },
  }),
}));

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const msg = async (p: Promise<unknown>) => { try { return await p; } catch (e) { return decodeURIComponent((e as Error).message); } };
beforeEach(() => { h.calls.length = 0; h.writes.length = 0; });

describe("F67: relatórios e atas sem a permissão 'relatorios'", () => {
  it("relatório: não gera nem salva slides", async () => {
    const r = await import("@/app/c/[slug]/relatorios/actions");
    expect(await msg(r.generateReport(form({ slug: "a", modelo: "mensal" })))).toMatch(/O seu perfil não pode gerar relatórios/);
    expect(await r.saveSlides("a", "r1", [])).toEqual({ ok: false, message: "O seu perfil não pode editar relatórios." });
    expect(h.calls).toEqual([]); expect(h.writes).toEqual([]);
  });
  it("ata: não cria, não edita e não chama a IA", async () => {
    const a = await import("@/app/c/[slug]/relatorios/atas/actions");
    expect(await msg(a.createAta(form({ slug: "a", conteudo: "pauta" })))).toMatch(/O seu perfil não pode criar atas/);
    expect(await a.updateAta("a", "x", "t", "c")).toEqual({ ok: false, message: "O seu perfil não pode editar atas." });
    expect(await a.generateMeetingMinutes("a", "pontos da reunião")).toEqual({ error: "O seu perfil não pode criar ou editar atas." });
    expect(h.calls).toEqual([]); expect(h.writes).toEqual([]);
  });

});
