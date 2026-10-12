// Selo "API oficial" e nomes da tela de Canais, renderizados no servidor (sem navegador, sem rede, sem action real).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { GatewayChannelCard, pickGatewayCard } from "@/components/gateway-channel-card";
import { OfficialApiBadge } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";

const noop = vi.fn(async () => { throw new Error("a action real não deve rodar na renderização"); });
const gateway = (status: string) => renderToStaticMarkup(createElement(GatewayChannelCard, {
  slug: "empresa-a", card: pickGatewayCard([{ id: "g1", kind: "whatsapp_gateway", name: "Canal", status, settings: {} }], [{ channel_id: "g1", status }]), connect: noop, disconnect: noop,
}));

describe("selo de API oficial", () => {
  it("tem o texto 'API oficial da Meta' no aria-label e no tooltip, e é alcançável pelo teclado", () => {
    const html = renderToStaticMarkup(createElement(OfficialApiBadge));
    expect(html).toContain('aria-label="API oficial da Meta"');
    expect(html).toContain('role="tooltip"');
    expect(html).toContain(">API oficial da Meta</span>");
    expect(html).toContain('tabindex="0"');
    expect(html).toContain("group-focus-visible:opacity-100");
  });
  it("o azul fica só no selo: o mapa de nomes e cores dos canais não muda", () => {
    expect(CHANNEL_LABEL).toMatchObject({ whatsapp: "WhatsApp", instagram: "Instagram" });
  });
});

describe("WhatsApp não oficial sem a palavra Gateway na tela", () => {
  it.each(["desconectado", "aguardando_qr", "conectado", "erro"])("estado %s: título novo, sem 'Gateway' visível e sem selo de API oficial", (status) => {
    const html = gateway(status);
    expect(html).toContain("WhatsApp API não oficial");
    expect(html.replace(/<[^>]+>/g, " ")).not.toMatch(/gateway/i);
    expect(html).not.toContain("data-official-api");
    expect(html).toContain('data-channel="whatsapp_gateway"'); // o identificador técnico não muda
  });
  it("sem canal criado também mostra o card com o nome novo", () => {
    const html = renderToStaticMarkup(createElement(GatewayChannelCard, { slug: "empresa-a", card: null, connect: noop, disconnect: noop }));
    expect(html).toContain("WhatsApp API não oficial");
    expect(html).not.toContain("data-official-api");
  });
});
