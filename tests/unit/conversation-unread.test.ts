import { describe, expect, it } from "vitest";
import { setConversationUnread } from "@/lib/conversation-unread";

// Banco falso: devolve o que o teste mandar e guarda o que foi chamado.
const fake = (res: { data: { id: string }[] | null; error: { message: string } | null }) => {
  const calls: { patch?: { unread_at: string | null }; eq: [string, string][] } = { eq: [] };
  const chain = { eq: (c: string, v: string) => { calls.eq.push([c, v]); return chain; }, select: async () => res };
  const db = { from: () => ({ update: (patch: { unread_at: string | null }) => { calls.patch = patch; return chain; } }) };
  return { db, calls };
};

describe("setConversationUnread", () => {
  it("marca como não lida com a data de agora, só dentro da empresa", async () => {
    const { db, calls } = fake({ data: [{ id: "c1" }], error: null });
    expect(await setConversationUnread(db, "emp", "c1", true)).toEqual({ ok: true });
    expect(typeof calls.patch?.unread_at).toBe("string");
    expect(calls.eq).toEqual([["id", "c1"], ["client_id", "emp"]]);
  });
  it("marca como lida limpando a coluna", async () => {
    const { db, calls } = fake({ data: [{ id: "c1" }], error: null });
    await setConversationUnread(db, "emp", "c1", false);
    expect(calls.patch).toEqual({ unread_at: null });
  });
  it("erro do banco não vira sucesso", async () => {
    const { db } = fake({ data: null, error: { message: "boom" } });
    expect(await setConversationUnread(db, "emp", "c1", true)).toMatchObject({ ok: false });
  });
  it("nenhuma linha atualizada (sem permissão ou outra empresa) é falha", async () => {
    const { db } = fake({ data: [], error: null });
    expect(await setConversationUnread(db, "emp", "c1", true)).toMatchObject({ ok: false, error: expect.stringContaining("permissão") });
  });
});
