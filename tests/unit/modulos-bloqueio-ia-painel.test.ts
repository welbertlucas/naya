// A IA da barra do painel só recebe as ferramentas das áreas que a empresa tem (runAssistantAI de verdade, IA simulada).
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ tools: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai", () => ({
  chat: async (a: { tools: Record<string, unknown> }) => { h.tools = Object.keys(a.tools).sort(); return { ok: true, text: "ok", provider: "openai", failed: [] }; },
}));
vi.mock("@/lib/brain-data", () => ({ loadBrain: async () => ({}), knowledgeChunks: () => [] }));
vi.mock("@/lib/pending-actions", () => ({ createPendingAction: async () => ({ id: "p1" }) }));

import { runAssistantAI } from "@/lib/assistant-ai";

const ctx = { supabase: {} as never, client: { id: "c1", slug: "a", name: "A" } };
const chain = [{ provider: "openai" as const, model: "m" }];
const AGENDA = ["faltas", "propor_agendamento", "propor_desmarcacao", "ver_agenda", "ver_livres"];
beforeEach(() => { h.tools = []; });

describe("runAssistantAI e as ferramentas da Agenda", () => {
  it("sem bloqueio a IA recebe todas as ferramentas, inclusive as da Agenda", async () => {
    await runAssistantAI(ctx, "oi", chain, null);
    for (const t of AGENDA) expect(h.tools).toContain(t);
    expect(h.tools).toContain("buscar_contato");
  });
  it("com a Agenda bloqueada as ferramentas da Agenda não são oferecidas e as outras continuam", async () => {
    await runAssistantAI(ctx, "oi", chain, null, ["agenda"]);
    for (const t of AGENDA) expect(h.tools, t).not.toContain(t);
    expect(h.tools).toContain("buscar_contato");
    expect(h.tools.length).toBeGreaterThan(0);
  });
});
