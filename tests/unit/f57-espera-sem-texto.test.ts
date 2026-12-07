// F57: waiting_reply devolve last_text = null para quem não tem a permissão Conversas. A lista do assistente não pode quebrar com isso.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/metrics", () => ({
  panelSummary: async () => ({}),
  waitingReply: async () => [
    { conversation_id: "v1", contact_id: "c1", contact_name: "Carla", channel: "whatsapp", since: "2026-12-07T10:00:00Z", last_text: null },
    { conversation_id: "v2", contact_id: "c2", contact_name: "Bruno", channel: "whatsapp", since: "2026-12-07T10:05:00Z", last_text: "Quero saber o preço" },
  ],
}));

const { waiting } = await import("@/lib/assistant");

describe("F57: quem espera resposta sem o texto", () => {
  it("lista o nome sem o texto quando ele vem vazio, e com o texto quando vem", async () => {
    const r = await waiting({ supabase: {} as never, client: { id: "x", slug: "a", name: "A" } } as never);
    expect(r.answer).toContain("2 pessoa(s) esperando a equipe");
    expect(r.answer).toContain("• Carla\n");
    expect(r.answer).toContain("• Bruno: “Quero saber o preço”");
    expect(r.answer).not.toContain("null");
  });
});
