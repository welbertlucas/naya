import { describe, expect, it } from "vitest";
import { CHANNELS, generateCopies } from "@/lib/copies";

const ctx = { company: "Studio Exemplo", assistant: "Naya", address: "Rua das Flores, 123", city: "São Paulo, SP", whatsapp: "(11) 3456-7890" };
const service = { name: "Drenagem linfática", price: 150, promoPrice: 129, promoUntil: "2026-10-31", duration: 60 };

describe("Legendas e copys", () => {
  it("3 versões com preço de promoção, endereço e hashtags no Instagram", () => {
    const r = generateCopies({ objective: "promocao", channel: "instagram", tone: "acolhedor", service }, ctx);
    expect(r).toHaveLength(3);
    expect(r[0]).toContain("de R$ 150 por R$ 129 até 31/10");
    expect(r[0]).toContain("📍 Rua das Flores, 123, São Paulo");
    expect(r[0]).toContain("#studioexemplo");
  });
  it("WhatsApp começa com o nome do cliente; tom profissional sem emoji", () => {
    const r = generateCopies({ objective: "agenda", channel: "whatsapp", tone: "profissional", service }, ctx);
    expect(r[0].startsWith("Oi, {primeiro_nome}!")).toBe(true);
    expect(r.join(" ")).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
  });
  it("respeita o limite de cada canal", () => {
    const long = "x".repeat(500);
    for (const c of Object.keys(CHANNELS) as (keyof typeof CHANNELS)[]) {
      for (const t of generateCopies({ objective: "dica", channel: c, tone: "animado", service, details: long }, ctx)) expect(t.length).toBeLessThanOrEqual(CHANNELS[c].max);
    }
  });
});
