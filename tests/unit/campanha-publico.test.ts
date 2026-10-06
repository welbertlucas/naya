import { describe, expect, it } from "vitest";
import { audienceFromForm, isAudience } from "@/lib/campaign-audience";

const form = (entries: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
};

describe("público da campanha", () => {
  it("aceita só listas conhecidas", () => {
    expect(audienceFromForm(form([["type", "lista"], ["list", "sumiram"]]), ["sumiram"])).toEqual({ type: "lista", list: "sumiram" });
    expect(audienceFromForm(form([["type", "lista"], ["list", "inventada"]]), ["sumiram"])).toBeNull();
  });
  it("etiquetas sem repetição e filtro novo só com valores válidos", () => {
    expect(audienceFromForm(form([["type", "etiquetas"], ["tags", "vip"], ["tags", "vip"], ["tags", " botox "]]), [])).toEqual({ type: "etiquetas", tags: ["vip", "botox"] });
    expect(audienceFromForm(form([["type", "novo"], ["temperature_in", "quente"], ["temperature_in", "fervendo"], ["visits_gte", "2"], ["days_since_activity_gte", "-1"]]), []))
      .toEqual({ type: "novo", conditions: { temperature_in: ["quente"], visits_gte: 2 } });
    expect(audienceFromForm(form([["type", "novo"]]), [])).toBeNull();
    // o canal do ensaio do WhatsApp pelo gateway (F44) nunca entra num público de campanha: só canais conhecidos passam
    expect(audienceFromForm(form([["type", "novo"], ["channel_in", "whatsapp_gateway"]]), [])).toBeNull();
    expect(audienceFromForm(form([["type", "novo"], ["channel_in", "whatsapp_gateway"], ["channel_in", "whatsapp"]]), [])).toEqual({ type: "novo", conditions: { channel_in: ["whatsapp"] } });
    expect(audienceFromForm(form([["type", "filtro"], ["filter_id", "x' or 1=1"]]), [])).toBeNull();
  });
  it("reconhece o formato salvo", () => {
    expect(isAudience({ type: "todos" })).toBe(true);
    expect(isAudience({})).toBe(false);
  });
});
