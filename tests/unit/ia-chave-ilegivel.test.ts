import { beforeEach, describe, expect, it, vi } from "vitest";

const SEALED = "v1.aXY=.dGFn.ZGFkb3M="; // texto cifrado de mentira
const PLAIN = "sk-chave-em-claro-123";
const mocks = vi.hoisted(() => ({ decrypt: vi.fn(), generateText: vi.fn(), keys: [] as { name: string; value_enc: string }[], inserts: [] as unknown[] }));

vi.mock("@/lib/secrets", () => ({ decrypt: mocks.decrypt }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () => ({ eq: () => ({ eq: () => ({ is: async () => ({ data: mocks.keys }) }) }) }),
      insert: async (row: unknown) => { if (table === "ai_usage") mocks.inserts.push(row); return { error: null }; },
    }),
  }),
}));
vi.mock("ai", async (orig) => ({ ...(await orig<typeof import("ai")>()), generateText: mocks.generateText }));

import { chat, transcribe } from "@/lib/ai";

const base = { clientId: "c1", instructions: "x", messages: [{ role: "user" as const, content: "oi" }] };
const chain = [{ provider: "openai" as const, model: "m1" }, { provider: "anthropic" as const, model: "m2" }];
const authFail = () => { throw new Error("Unsupported state or unable to authenticate data"); };

beforeEach(() => {
  mocks.decrypt.mockReset();
  mocks.generateText.mockReset();
  mocks.keys = [{ name: "openai", value_enc: SEALED }, { name: "anthropic", value_enc: SEALED }, { name: "google", value_enc: SEALED }];
  mocks.inserts = [];
});

describe("IA com chave que não abre (outra NAYA_SECRET)", () => {
  it("o provedor com chave ilegível é pulado e o próximo responde", async () => {
    mocks.decrypt.mockImplementation((s: string) => { if (mocks.decrypt.mock.calls.length === 1) authFail(); return s && PLAIN; });
    mocks.generateText.mockResolvedValue({ text: " ok ", totalUsage: { inputTokens: 1, outputTokens: 1 } });
    const r = await chat({ ...base, chain });
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.provider).toBe("anthropic"); expect(r.failed).toHaveLength(1); }
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
  });

  it("todas ilegíveis: devolve o erro final de sempre, sem chamar a IA e sem vazar segredo", async () => {
    mocks.decrypt.mockImplementation(authFail);
    const r = await chat({ ...base, chain });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.failed).toHaveLength(2);
      expect(r.error).toBe(r.failed.join(" "));
      for (const t of [r.error, ...r.failed]) { expect(t).not.toContain(SEALED); expect(t).not.toContain(PLAIN); expect(t).not.toMatch(/authenticate|Unsupported state/i); }
    }
    expect(mocks.generateText).not.toHaveBeenCalled();
  });

  it("chaves que abrem seguem o caminho normal", async () => {
    mocks.decrypt.mockReturnValue(PLAIN);
    mocks.generateText.mockResolvedValue({ text: "oi", totalUsage: { inputTokens: 1, outputTokens: 1 } });
    const r = await chat({ ...base, chain });
    expect(r.ok && r.provider).toBe("openai");
    expect(r.failed).toEqual([]);
  });

  it("sem chave salva continua sendo 'falta a chave'", async () => {
    mocks.keys = [];
    mocks.decrypt.mockReturnValue(null);
    const r = await chat({ ...base, chain: [chain[0]] });
    expect(!r.ok && r.error).toContain("falta a chave");
  });

  it("transcrição devolve null (sem quebrar) quando a chave do Gemini não abre", async () => {
    mocks.decrypt.mockImplementation(authFail);
    await expect(transcribe({ clientId: "c1", audio: new Uint8Array([1]), mime: "audio/ogg" })).resolves.toBeNull();
    expect(mocks.generateText).not.toHaveBeenCalled();
  });
});
