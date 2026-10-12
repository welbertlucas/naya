// A conversa escolhida para mensagens proativas é a mais recente entre as de canal com adaptador e conectado:
// Instagram/Messenger (sem adaptador) não podem roubar o lembrete. Sem nenhuma entregável, cai na mais recente.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { latestDeliverableConversation } = await import("@/lib/conversation-pick");

function fakeDb(rows: { id: string; kind: string; status: string; at: number }[]) {
  const calls: string[] = [];
  const q = () => {
    const c: Record<string, unknown> = {};
    c.select = () => c; c.eq = () => c; c.in = (_col: string, kinds: string[]) => { c.kinds = kinds; return c; }; c.order = () => c; c.limit = () => c;
    c.maybeSingle = async () => {
      const ok = rows.filter((r) => !c.kinds || ((c.kinds as string[]).includes(r.kind) && r.status === "conectado")).sort((a, b) => b.at - a.at)[0];
      return { data: ok ? { id: ok.id, channels: { kind: ok.kind } } : null };
    };
    return c;
  };
  return { from: (_t: string) => { calls.push(_t); return { select: () => q() }; } } as never;
}

describe("conversa entregável", () => {
  it("pula o canal sem adaptador (Messenger) mais recente e usa o WhatsApp conectado", async () => {
    const db = fakeDb([{ id: "ms", kind: "messenger", status: "conectado", at: 3 }, { id: "wa", kind: "whatsapp", status: "conectado", at: 2 }]);
    expect(await latestDeliverableConversation(db, "c", "p")).toEqual({ id: "wa", kind: "whatsapp" });
  });
  it("só tem canal sem adaptador (Messenger): cai na mais recente (o histórico explica o motivo)", async () => {
    const db = fakeDb([{ id: "ms", kind: "messenger", status: "conectado", at: 3 }]);
    expect(await latestDeliverableConversation(db, "c", "p")).toEqual({ id: "ms", kind: "messenger" });
  });
  it("Instagram conectado tem adaptador (Instagram Direct): é entregável e vale pela mais recente", async () => {
    const db = fakeDb([{ id: "ig", kind: "instagram", status: "conectado", at: 3 }, { id: "wa", kind: "whatsapp", status: "conectado", at: 2 }]);
    expect(await latestDeliverableConversation(db, "c", "p")).toEqual({ id: "ig", kind: "instagram" });
  });
  it("canal desconectado não conta como entregável", async () => {
    const db = fakeDb([{ id: "wa-off", kind: "whatsapp", status: "desconectado", at: 5 }, { id: "gw", kind: "whatsapp_gateway", status: "conectado", at: 1 }]);
    expect(await latestDeliverableConversation(db, "c", "p")).toEqual({ id: "gw", kind: "whatsapp_gateway" });
  });
  it("canal legado (Telegram) conectado no banco não conta: não tem adaptador e nunca é escolhido", async () => {
    const db = fakeDb([{ id: "tg", kind: "telegram", status: "conectado", at: 9 }, { id: "wa", kind: "whatsapp", status: "conectado", at: 1 }]);
    expect(await latestDeliverableConversation(db, "c", "p")).toEqual({ id: "wa", kind: "whatsapp" });
  });
});
