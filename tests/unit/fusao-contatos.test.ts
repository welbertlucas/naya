// A fusão automática de cadastros usa a fusão segura do banco e nunca mexe em contato com histórico protegido.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { mergeContact } = await import("@/lib/lead");

function fakeDb(opts: { protectedHistory: boolean | null; mergeOk?: boolean; mergeError?: boolean }) {
  const calls: { fn: string; args: unknown }[] = [];
  const db = {
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args });
      if (fn === "contact_has_protected_history") return { data: opts.protectedHistory };
      return { data: opts.mergeOk ?? true, error: opts.mergeError ? { message: "recusado" } : null };
    },
    from: () => { throw new Error("a fusão não pode escrever direto nas tabelas"); },
  };
  return { db: db as never, calls };
}

describe("mergeContact (fusão automática)", () => {
  it("histórico protegido: não funde nada", async () => {
    const t = fakeDb({ protectedHistory: true });
    expect(await mergeContact(t.db, "c1", "velho", "novo")).toBe(false);
    expect(t.calls.map((c) => c.fn)).toEqual(["contact_has_protected_history"]);
  });
  it("na dúvida (consulta falhou) não funde", async () => {
    const t = fakeDb({ protectedHistory: null });
    expect(await mergeContact(t.db, "c1", "velho", "novo")).toBe(false);
  });
  it("sem histórico protegido: chama a fusão segura do banco, identificada como automática", async () => {
    const t = fakeDb({ protectedHistory: false });
    expect(await mergeContact(t.db, "c1", "velho", "novo")).toBe(true);
    expect(t.calls[1]).toEqual({ fn: "merge_contacts_core", args: { survivor: "novo", dup: "velho", by_name: "Naya (automático)", choices: {} } });
  });
  it("se o banco recusar (relação desconhecida etc.), a fusão não é dada como feita", async () => {
    expect(await mergeContact(fakeDb({ protectedHistory: false, mergeError: true }).db, "c1", "velho", "novo")).toBe(false);
    expect(await mergeContact(fakeDb({ protectedHistory: false, mergeOk: false }).db, "c1", "velho", "novo")).toBe(false);
  });
  it("é a mesma pessoa: nada a fazer", async () => {
    const t = fakeDb({ protectedHistory: true });
    expect(await mergeContact(t.db, "c1", "x", "x")).toBe(true);
    expect(t.calls).toEqual([]);
  });
});
