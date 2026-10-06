import { describe, expect, it } from "vitest";
import { CHANNEL_LABEL, channelName } from "@/lib/channels";

describe("channelName", () => {
  it("mostra o nome de cada canal", () => {
    expect(channelName("whatsapp")).toBe("WhatsApp");
    expect(channelName("instagram")).toBe("Instagram");
  });

  it("mostra o gateway de ensaio como WhatsApp", () => {
    expect(channelName("whatsapp_gateway")).toBe("WhatsApp");
  });

  it("devolve undefined para canal desconhecido", () => {
    expect(channelName("canal_inexistente")).toBeUndefined();
  });

  it("não coloca o gateway nas listas de escolha (CHANNEL_LABEL)", () => {
    expect(Object.keys(CHANNEL_LABEL)).not.toContain("whatsapp_gateway");
  });
});
