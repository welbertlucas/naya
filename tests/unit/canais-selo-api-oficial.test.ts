// Selo "API oficial" e nomes da tela de Canais, renderizados no servidor (sem navegador, sem rede, sem action real).
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");

describe("limpeza de canais na interface", () => {
  it("Canais: o cartão oficial só mostra a conexão de verdade, nunca o canal de exemplo", () => {
    const page = read("src/app/c/[slug]/configuracoes/canais/page.tsx");
    expect(page).toContain('const c = k === "whatsapp" ? wa : ig;');
    expect(page).not.toContain("(exemplo)");
    expect(page).not.toContain("byKind");
  });
  it("Messenger saiu dos nomes, das cores, do quadro de automações e da busca do menu", () => {
    expect(Object.keys(CHANNEL_LABEL)).not.toContain("messenger");
    for (const f of ["src/lib/channels.ts", "src/lib/automacoes-board.ts", "src/components/client-nav.tsx"]) expect(read(f)).not.toMatch(/messenger/i);
  });
  it("Conversas: o Telegram não aparece no filtro, na lista nem nas contagens (os dados ficam no banco)", () => {
    const page = read("src/app/c/[slug]/conversas/page.tsx");
    expect(page).toContain('const CHANNELS = ["whatsapp", "instagram"];');
    expect(page).toContain('.neq("channels.kind", HIDDEN_CHANNEL)');
    expect((page.match(/neq\("channels\.kind", HIDDEN_CHANNEL\)/g) ?? []).length).toBe(2); // contagens e lista
    expect(page).not.toMatch(/delete\(|\.from\("(messages|conversations)"\)\.delete/);
  });
});
