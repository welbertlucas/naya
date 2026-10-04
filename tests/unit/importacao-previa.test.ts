// Importar contatos em dois passos: a prévia NÃO grava nada e mostra, linha a linha, o que vai acontecer (inclusive repetição dentro da
// própria planilha); a importação de verdade grava exatamente o que a prévia anunciou.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error(`REDIRECT ${u}`); }, notFound: () => { throw new Error("404"); } }));
vi.mock("next/server", () => ({ after: () => undefined }));
const mem = await import("./_memdb");
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mem.memClient }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => { const q: Record<string, unknown> = {}; q.select = () => q; q.eq = () => q; q.maybeSingle = async () => ({ data: { id: "c1", slug: "loja", name: "Loja" } }); return q; },
    rpc: async (fn: string) => ({ data: fn === "has_perm" ? true : "Equipe" }),
  }),
}));
vi.mock("@/lib/contact-resolve", async (orig) => {
  const real = await orig<typeof import("@/lib/contact-resolve")>();
  return { ...real, loadContactPool: async () => new real.ContactPool([{ id: "k1", name: "Ana Existente", phone: "5511999990001", email: null, cpf: null, birthday: null, needs_review: false, tags: [] }]) };
});
const { previewImportContacts, importContacts } = await import("@/app/c/[slug]/actions");

const csv = ["Nome;Telefone;E-mail", "Bia Nova;11 99999-0002;", "Ana Outra;11 99999-0001;", "Bia de novo;11 99999-0002;", ";11 99999-0003;", "Caio;123;", "Duda;;duda@x.com"].join("\n");
const form = () => { const f = new FormData(); f.set("slug", "loja"); f.set("arquivo", new File([csv], "c.csv", { type: "text/csv" })); return f; };

describe("importação com prévia", () => {
  beforeEach(() => mem.resetDb());
  it("prévia: classifica cada linha e não grava nada", async () => {
    const p = await previewImportContacts(form());
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.rows.map((r) => [r.line, r.status])).toEqual([[2, "novo"], [3, "repetido"], [4, "repetido"], [5, "erro"], [6, "erro"], [7, "novo"]]);
    expect(p.rows[1].reason).toMatch(/Ana Existente.*telefone/);
    expect(p.rows[2].reason).toMatch(/linha 2 da planilha/); // repetição dentro da própria planilha
    expect([p.novos, p.revisar, p.repetidos, p.erros]).toEqual([2, 0, 2, 2]);
    expect(mem.db.contacts ?? []).toHaveLength(0);
    expect(mem.db.contact_resolution_log ?? []).toHaveLength(0);
  });
  it("importar: grava só o que a prévia disse que entra", async () => {
    await expect(importContacts(form())).rejects.toThrow(/REDIRECT .*2%20contato\(s\)%20importado/);
    expect((mem.db.contacts ?? []).map((c) => c.name)).toEqual(["Bia Nova", "Duda"]);
  });
  it("arquivo inválido: a prévia devolve a mensagem, sem redirecionar", async () => {
    const f = new FormData(); f.set("slug", "loja"); f.set("arquivo", new File(["Telefone\n123"], "x.csv"));
    expect(await previewImportContacts(f)).toEqual({ ok: false, message: expect.stringMatching(/coluna “Nome”/) });
  });
});
