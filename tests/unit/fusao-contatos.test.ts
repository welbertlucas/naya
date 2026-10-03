// A fusão de cadastros duplicados nunca apaga em silêncio um contato com histórico protegido (ex.: respostas e aceites de questionário).
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { mergeContact } = await import("@/lib/lead");

function fakeDb(opts: { protectedHistory: boolean; deleteFails?: boolean }) {
  const ops: string[] = [];
  const chain = (table: string, op: string) => {
    const c: Record<string, unknown> = {};
    c.eq = () => c;
    c.then = (ok: (v: unknown) => unknown) => { ops.push(`${op}:${table}`); return Promise.resolve({ error: op === "delete" && opts.deleteFails ? { message: "recusado" } : null }).then(ok); };
    return c;
  };
  const db = {
    rpc: async () => ({ data: opts.protectedHistory }),
    from: (t: string) => ({ update: () => chain(t, "update"), delete: () => chain(t, "delete") }),
  };
  return { db: db as never, ops };
}

describe("mergeContact", () => {
  it("cadastro antigo com histórico protegido: não mexe em nada e avisa que não fundiu", async () => {
    const t = fakeDb({ protectedHistory: true });
    expect(await mergeContact(t.db, "c1", "velho", "novo")).toBe(false);
    expect(t.ops).toEqual([]); // nem moveu conversas/identidades, nem apagou
  });
  it("sem histórico protegido: move o que é do cadastro antigo e apaga", async () => {
    const t = fakeDb({ protectedHistory: false });
    expect(await mergeContact(t.db, "c1", "velho", "novo")).toBe(true);
    expect(t.ops).toEqual(expect.arrayContaining(["update:contact_identities", "update:conversations", "update:contact_memory", "delete:contacts"]));
  });
  it("se o banco recusar apagar, o cadastro fica e a fusão não é dada como feita", async () => {
    const t = fakeDb({ protectedHistory: false, deleteFails: true });
    expect(await mergeContact(t.db, "c1", "velho", "novo")).toBe(false);
  });
  it("é a mesma pessoa: nada a fazer", async () => {
    const t = fakeDb({ protectedHistory: true });
    expect(await mergeContact(t.db, "c1", "x", "x")).toBe(true);
    expect(t.ops).toEqual([]);
  });
});
