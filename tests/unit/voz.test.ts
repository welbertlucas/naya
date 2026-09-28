import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
const { speakable, voiceFor } = await import("@/lib/speech");

describe("voz da Naya", () => {
  it("voz certa para o idioma e o gênero; idioma sem voz não gera áudio", () => {
    expect(voiceFor("pt", "feminina")).toEqual({ locale: "pt-BR", name: "pt-BR-FranciscaNeural" });
    expect(voiceFor("zh-Hant", "masculina")).toEqual({ locale: "zh-CN", name: "zh-CN-YunxiNeural" });
    expect(voiceFor("es", "masculina")?.name).toBe("es-ES-AlvaroNeural");
    expect(voiceFor("sw", "feminina")).toBeNull();
  });
  it("texto falável: sem emojis, marcações e links", () => {
    expect(speakable("*Welbert:*\n📍 Rua das Flores, 123 😊\n\n1️⃣ Agendar\nVeja: https://naya.app/agendar/x")).toBe("Welbert:\nRua das Flores, 123\n1 Agendar\nVeja:");
  });
});
