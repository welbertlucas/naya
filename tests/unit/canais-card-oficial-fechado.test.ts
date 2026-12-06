// Configurações → Canais: os cards "WhatsApp API oficial" e "Instagram API oficial" abrem sempre FECHADOS (com ou sem registro, em qualquer status); o card do WhatsApp pelo celular não muda.
// A página real é renderizada no servidor (sem navegador, sem rede), com dados e ações simulados. A interação de abrir/fechar é a do próprio <details> do navegador.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ channels: [] as Row[], instances: [] as Row[], noop: async () => undefined }));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/data", () => ({ getClientBySlug: async () => ({ id: "emp-a", slug: "emp-a", name: "Empresa A" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => ({ select: () => ({ eq: () => ({ order: async () => ({ data: t === "channels" ? h.channels : [] }), then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: t === "gateway_instances" ? h.instances : [] }).then(ok) }) }) }),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/gateway/phone", () => ({ loadGatewayPhone: async () => null }));
vi.mock("@/lib/gateway/connection", () => ({ gatewayCredentialState: async () => ({ status: "ok" }) }));
vi.mock("@/lib/gateway/provision", () => ({ gatewayProvisionConfig: () => ({ ok: true }) }));
vi.mock("@/lib/channels/whatsapp", () => ({ whatsappVerifyToken: () => "token-de-verificacao" }));
vi.mock("@/lib/channels/instagram", () => ({ instagramConfig: () => null, instagramVerifyToken: () => "token-ig" }));
vi.mock("@/app/c/[slug]/configuracoes/actions", () => ({
  connectWhatsApp: h.noop, disconnectInstagram: h.noop, connectWhatsAppGateway: h.noop, disconnectWhatsAppGateway: h.noop, disconnectWhatsApp: h.noop, rebuildWhatsAppGateway: h.noop, setWhatsAppGatewayPresence: h.noop, setWhatsAppGatewayAiReply: h.noop,
}));

import ChannelSettings from "@/app/c/[slug]/configuracoes/canais/page";

const render = async () => renderToStaticMarkup(await ChannelSettings({ params: Promise.resolve({ slug: "emp-a" }), searchParams: Promise.resolve({}) } as never));
// Abertura do <details> de cada card, lida do HTML renderizado.
const details = (html: string, channel: string) => {
  const tag = html.match(new RegExp(`<details[^>]*data-channel="${channel}"[^>]*>`))?.[0] ?? "";
  return { found: tag !== "", open: /\sopen(=|\s|>)/.test(tag) };
};
const wa = (status: string) => ({ id: "w1", kind: "whatsapp", name: "WhatsApp", status, active: true, external_id: "1333516293179938", settings: { waba_id: "1" } });
const ig = (status: string) => ({ id: "i1", kind: "instagram", name: "Instagram", status, active: true, external_id: "17841400000000000", settings: {} });
const gw = (status: string) => ({ id: "g1", kind: "whatsapp_gateway", name: "WhatsApp pelo celular", status, active: true, external_id: "gw-1", settings: { ai_reply: true } });

beforeEach(() => { h.channels = []; h.instances = []; });

describe("estado inicial dos cards em Configurações → Canais", () => {
  it("empresa sem nenhuma conexão: WhatsApp API oficial FECHADO (antes abria sozinho)", async () => {
    expect(details(await render(), "whatsapp")).toEqual({ found: true, open: false });
  });
  it("só o canal de exemplo (id que não é de número real): continua fechado", async () => {
    h.channels = [{ id: "ex", kind: "whatsapp", name: "Exemplo", status: "conectado", active: true, external_id: "exemplo", settings: {} }];
    expect(details(await render(), "whatsapp").open).toBe(false);
  });
  it.each(["conectado", "desconectado", "erro"])("WhatsApp oficial com conexão real (%s): fechado", async (status) => {
    h.channels = [wa(status)];
    expect(details(await render(), "whatsapp")).toEqual({ found: true, open: false });
  });
  it("o conteúdo do card continua no HTML (só não vem aberto): passos de conexão e formulário", async () => {
    const html = await render();
    expect(html).toContain("Onde achar os dados");
    expect(html).toContain('name="phone_number_id"');
  });
});

describe("Instagram API oficial também nasce fechado", () => {
  it("sem registro: fechado", async () => {
    expect(details(await render(), "instagram")).toEqual({ found: true, open: false });
  });
  it.each(["conectado", "desconectado", "erro"])("com conexão real (%s): fechado", async (status) => {
    h.channels = [ig(status)];
    expect(details(await render(), "instagram")).toEqual({ found: true, open: false });
  });
});

describe("abrir e fechar continua sendo do usuário", () => {
  it.each(["whatsapp", "instagram"])("%s: é um <details> com <summary> clicável, sem trava nem estado controlado pela página", async (k) => {
    const html = await render();
    const card = html.slice(html.indexOf(`<details`, html.indexOf(`data-channel="${k}"`) - 40));
    const tag = card.match(/^<details[^>]*>/)![0];
    expect(tag).not.toMatch(/\sopen(=|\s|>)/); // recolhido de início
    expect(tag).not.toMatch(/disabled|inert|onToggle|aria-disabled/); // nada impede o clique
    expect(card.slice(tag.length, tag.length + 40)).toMatch(/^<summary[^>]*cursor-pointer/); // o título é o controle de abrir/fechar
  });
  it("o conteúdo dos dois cards continua no HTML para abrir (passos e formulário do WhatsApp; passos do Instagram)", async () => {
    const html = await render();
    expect(html).toContain("Onde achar os dados");
    expect(html).toContain('name="phone_number_id"');
    expect(html).toContain("A conta precisa ser profissional");
  });
});

describe("os outros cards não mudam", () => {
  it("WhatsApp pelo celular: desconectado abre, conectado fecha (regra do próprio card)", async () => {
    h.channels = [gw("desconectado")];
    expect(details(await render(), "whatsapp_gateway").open).toBe(true);
    h.channels = [gw("conectado")]; h.instances = [{ channel_id: "g1", status: "conectado", connected_at: null }];
    expect(details(await render(), "whatsapp_gateway").open).toBe(false);
  });
  it("o controle de presença e os avisos dos canais sem a opção continuam na tela", async () => {
    h.channels = [gw("conectado")]; h.instances = [{ channel_id: "g1", status: "conectado", connected_at: null }];
    const html = await render();
    expect(html).toContain("data-presence-control");
    expect(html).toContain('data-presence-unavailable="whatsapp"');
    expect(html).toContain('data-presence-unavailable="instagram"');
  });
});

describe("aviso do número antes de conectar o WhatsApp API oficial", () => {
  const warning = (html: string, channel: string) => {
    const from = html.indexOf(`data-channel="${channel}"`);
    const next = html.indexOf("<details", from + 10);
    const card = html.slice(from, next === -1 ? undefined : html.indexOf("data-channel=", from + 10));
    return card.includes("data-official-number-warning") ? card.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") : null;
  };
  it("sem conexão: o card oficial explica que o número não pode estar em uso no WhatsApp do celular", async () => {
    const t = warning(await render(), "whatsapp");
    expect(t).toContain("Antes de conectar");
    expect(t).toContain("não pode estar em uso no WhatsApp nem no WhatsApp Business do celular");
    expect(t).toContain("a conta do WhatsApp dele precisa ser excluída antes de registrá-lo na API");
    expect(t).toContain("deixa de funcionar no aplicativo do celular");
  });
  it("explica a exceção da coexistência sem prometê-la: só WhatsApp Business, só por parceiro da Meta, ainda não oferecida pela Naya", async () => {
    const t = warning(await render(), "whatsapp");
    expect(t).toContain("coexistência");
    expect(t).toContain("app WhatsApp Business (não vale para o WhatsApp comum)");
    expect(t).toContain("só é liberada na conexão feita por um parceiro da Meta");
    expect(t).toContain("a Naya ainda não oferece essa opção");
    expect(t).toContain("ao conectar aqui, vale a regra acima");
  });
  it("desconectado ou com erro: o aviso continua; conectado: não aparece mais", async () => {
    h.channels = [wa("desconectado")];
    expect(warning(await render(), "whatsapp")).not.toBeNull();
    h.channels = [wa("erro")];
    expect(warning(await render(), "whatsapp")).not.toBeNull();
    h.channels = [wa("conectado")];
    expect(warning(await render(), "whatsapp")).toBeNull();
  });
  it("só no WhatsApp oficial: Instagram e WhatsApp pelo celular não mostram esse aviso", async () => {
    h.channels = [gw("desconectado")];
    const html = await render();
    expect(warning(html, "instagram")).toBeNull();
    expect(warning(html, "whatsapp_gateway")).toBeNull();
    expect((html.match(/data-official-number-warning/g) ?? []).length).toBe(1);
  });
});

