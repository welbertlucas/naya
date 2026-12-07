// F67: rotina diária que apaga as fotos do criador de artes sem uso há 60 dias (POST /api/cron/limpeza-fotos).
// Até aqui só a escolha das fotos tinha teste; aqui a remoção acontece de verdade num armazenamento em memória,
// passando pela senha da rotina, pelas pastas de cada empresa e pelas referências de artes e modelos.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAdmin } from "../support/fake-admin";

type Entry = { name: string; id: string | null; created_at?: string };
const h = vi.hoisted(() => ({
  admin: null as unknown as ReturnType<typeof import("../support/fake-admin").fakeAdmin>,
  files: new Map<string, Entry[]>(),
  removed: [] as string[][],
  removeError: null as { message: string } | null,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => (h.admin.db as unknown as { from: (t: string) => unknown }).from(t),
    storage: {
      from: (bucket: string) => ({
        list: async (prefix: string, o: { limit: number; offset?: number }) => {
          if (bucket !== "artes") return { data: [], error: { message: "bucket errado" } };
          const all = prefix === "" ? [...h.files.keys()].map((name) => ({ name, id: null })) : h.files.get(prefix) ?? [];
          return { data: all.slice(o.offset ?? 0, (o.offset ?? 0) + o.limit), error: null };
        },
        remove: async (paths: string[]) => {
          if (h.removeError) return { data: null, error: h.removeError };
          h.removed.push(paths);
          for (const p of paths) { const [folder, name] = p.split("/"); h.files.set(folder, (h.files.get(folder) ?? []).filter((f) => f.name !== name)); }
          return { data: paths, error: null };
        },
      }),
    },
  }),
}));

const { POST } = await import("@/app/api/cron/limpeza-fotos/route");

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const call = (auth?: string, query = "") => POST(new Request(`https://naya.test/api/cron/limpeza-fotos${query}`, { method: "POST", headers: auth ? { authorization: auth } : {} }));

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "segredo-da-rotina");
  h.admin = fakeAdmin();
  h.removed = [];
  h.removeError = null;
  h.files = new Map<string, Entry[]>([
    [A, [
      { name: "velha-sem-uso.jpg", id: "1", created_at: ago(90) },
      { name: "velha-na-arte.jpg", id: "2", created_at: ago(90) },
      { name: "velha-no-modelo.jpg", id: "3", created_at: ago(90) },
      { name: "nova-sem-uso.jpg", id: "4", created_at: ago(10) },
      { name: "igual.jpg", id: "5", created_at: ago(90) },
      { name: ".emptyFolderPlaceholder", id: "6", created_at: ago(400) },
    ]],
    [B, [{ name: "igual.jpg", id: "7", created_at: ago(90) }]],
    ["pasta-que-nao-e-empresa", [{ name: "x.jpg", id: "8", created_at: ago(400) }]],
  ]);
  h.admin.seed("content_arts",
    { client_id: A, content: { photo: `${A}/velha-na-arte.jpg` } },
    { client_id: B, content: { photo: `https://xyz.supabase.co/storage/v1/object/public/artes/${B}/igual.jpg` } });
  h.admin.seed("art_templates", { client_id: A, content: { photo: `${A}/velha-no-modelo.jpg` } });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/cron/limpeza-fotos", () => {
  it("apaga de verdade só as fotos antigas sem uso de cada empresa", async () => {
    const res = await call("Bearer segredo-da-rotina");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ removed: 2, orphans: 2, dryRun: false });
    expect(h.removed.flat().sort()).toEqual([`${A}/igual.jpg`, `${A}/velha-sem-uso.jpg`]);
    expect(h.files.get(A)!.map((f) => f.name).sort()).toEqual([".emptyFolderPlaceholder", "nova-sem-uso.jpg", "velha-na-arte.jpg", "velha-no-modelo.jpg"]);
    expect(h.files.get(B)!.map((f) => f.name)).toEqual(["igual.jpg"]); // usada pela arte da própria empresa B
    expect(h.files.get("pasta-que-nao-e-empresa")).toHaveLength(1); // pasta que não é de empresa nunca é tocada
  });

  it("a referência de uma empresa não protege a foto de mesmo nome de outra empresa", async () => {
    await call("Bearer segredo-da-rotina");
    expect(h.removed.flat()).toContain(`${A}/igual.jpg`);
    expect(h.removed.flat()).not.toContain(`${B}/igual.jpg`);
  });

  it("?dry=1 só lista o que sairia, sem apagar", async () => {
    const body = await (await call("Bearer segredo-da-rotina", "?dry=1")).json();
    expect(body).toMatchObject({ removed: 0, orphans: 2, dryRun: true });
    expect(body.paths.sort()).toEqual([`${A}/igual.jpg`, `${A}/velha-sem-uso.jpg`]);
    expect(h.removed).toEqual([]);
  });

  it.each([
    ["sem senha", undefined],
    ["senha errada", "Bearer outra"],
    ["senha com tamanho diferente", "Bearer segredo-da-rotina-e-mais"],
  ])("%s: 401 e nada é apagado", async (_n, auth) => {
    expect((await call(auth)).status).toBe(401);
    expect(h.removed).toEqual([]);
  });

  it("sem CRON_SECRET configurado no servidor: recusa até a senha vazia", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
    expect(h.removed).toEqual([]);
  });

  it("referências ilegíveis: para sem apagar nada (não trata foto em uso como sobra)", async () => {
    h.admin = fakeAdmin({ fail: (t) => (t === "art_templates" ? { code: "XX000", message: "falha" } : null) });
    await expect(call("Bearer segredo-da-rotina")).rejects.toThrow(/Leitura das artes e modelos falhou/);
    expect(h.removed).toEqual([]);
  });

  it("falha do armazenamento ao apagar: a rotina falha em vez de dizer que apagou", async () => {
    h.removeError = { message: "storage fora" };
    await expect(call("Bearer segredo-da-rotina")).rejects.toThrow(/Remoção falhou/);
  });
});
