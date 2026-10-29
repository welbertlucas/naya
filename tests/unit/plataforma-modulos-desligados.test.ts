// Interruptor da plataforma (src/lib/modules.ts, PLATFORM_OFF): módulo desligado para toda empresa, por cima do banco. Decisão do dono
// em 29/10/2026: a Naya não agenda por enquanto, em nenhum canal; no Instagram, quem quer a equipe recebe o link do WhatsApp.
import { beforeEach, describe, expect, it, vi } from "vitest";

// Aqui o interruptor fica LIGADO de verdade (a suíte inteira o deixa vazio em tests/support/plataforma-sem-desligados.ts).
vi.mock("@/lib/modules", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/modules")>()), PLATFORM_OFF: ["agenda"] }));
const h = vi.hoisted(() => ({ adminCalls: 0, gatewayPhone: null as string | null, channels: [] as { id: string; kind: string; name: string | null }[] }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => Promise.resolve(fn()) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => { const q: Record<string, unknown> = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { module_enforcement: "off" }, error: null }) }; return q; },
    rpc: async () => ({ data: [], error: null }),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => { const q: Record<string, unknown> = { select: () => q, eq: () => q, in: () => q, order: async () => ({ data: h.channels, error: null }), maybeSingle: async () => ({ data: { module_enforcement: "off" }, error: null }) }; return q; },
    rpc: async () => { h.adminCalls += 1; return { data: true, error: null }; },
  }),
}));
vi.mock("@/lib/gateway/phone", () => ({ loadGatewayPhone: async () => h.gatewayPhone }));

import { platformAccess, platformOff, OPEN_ACCESS } from "@/lib/module-access";
import { getModuleAccess, getModuleAccessAdmin, moduleAllowed } from "@/lib/module-access-data";
import { buildInstructions } from "@/lib/ai-prompt";
import { decideReply, type Knowledge, menuKeys, NO_AGENDA_TEXT, type ReplySettings } from "@/lib/reply";
import { needsLeadFor } from "@/lib/lead-rules";
import { instagramToWhatsapp, instagramToWhatsappText, whatsappDigits, whatsappLink } from "@/lib/instagram-whatsapp";
import { loadCompanyWhatsappLink } from "@/lib/instagram-whatsapp-data";
import { createAdminClient } from "@/lib/supabase/admin";

beforeEach(() => { h.adminCalls = 0; h.gatewayPhone = null; h.channels = []; });

describe("regras puras do interruptor", () => {
  it("lista vazia não muda nada; com chave, o módulo fica bloqueado como 'on' para qualquer estado do banco", () => {
    expect(platformAccess(OPEN_ACCESS, [])).toBe(OPEN_ACCESS);
    expect(platformAccess(OPEN_ACCESS, ["agenda"])).toEqual({ enforcement: "on", disabled: ["agenda"] });
    expect(platformAccess({ enforcement: "shadow", disabled: ["agenda"] }, ["agenda"])).toEqual({ enforcement: "on", disabled: ["agenda"] });
    expect(platformOff("agenda", [])).toBe(false);
    expect(platformOff("agenda", ["agenda"])).toBe(true);
  });
});

describe("camada de dados com a agenda desligada na plataforma", () => {
  it("getModuleAccess e getModuleAccessAdmin bloqueiam a agenda mesmo com enforcement 'off' no banco", async () => {
    expect(await getModuleAccess("c1")).toEqual({ enforcement: "on", disabled: ["agenda"] });
    expect(await getModuleAccessAdmin("c1")).toEqual({ enforcement: "on", disabled: ["agenda"] });
  });
  it("moduleAllowed devolve false sem consultar o banco", async () => {
    expect(await moduleAllowed("c1", "agenda", "teste")).toBe(false);
    expect(h.adminCalls).toBe(0);
  });
});

const k: Knowledge = {
  company: "Studio Exemplo", assistant: "Naya", topics: { como_agendar: "Mande o dia e o horário." }, faqs: [],
  offerings: [{ name: "Limpeza de pele", price: "R$ 180,00" }], bookingUrl: "https://naya.test/agendar/studio", agendaOff: true,
};
const s: ReplySettings = { mode: "cerebro_primeiro", menu: true, options: ["agendar", "precos", "endereco", "pagamento", "equipe"], greeting: null, aiAvailable: true, languages: ["pt", "en"] };

describe("chat sem agenda", () => {
  it("o menu não oferece 'Agendar um horário' (e as opções próprias continuam)", () => {
    expect(menuKeys(k, s)).toEqual(["precos", "endereco", "pagamento", "equipe"]);
    expect(menuKeys({ ...k, menuItems: [{ id: "x", label: "Estacionamento", answer: "Tem." }] }, s)).toEqual(["precos", "endereco", "pagamento", "equipe", "c:x"]);
    expect(decideReply("oi", [], k, s).text).not.toContain("Agendar um horário");
  });
  it("preços sem convite a agendar nem link", () => {
    const r = decideReply("quanto custa a limpeza de pele?", [], k, s);
    expect(r.text).toContain("Limpeza de pele: R$ 180,00");
    expect(r.text).not.toMatch(/agendar/i);
  });
  it("pedido de horário passa para a equipe (nunca a resposta de 'como agendar' nem o link), com o cadastro de 'falar com a equipe'", () => {
    const r = decideReply("quero marcar um horário", [], k, s);
    expect(r).toMatchObject({ layer: "equipe", handoff: true, text: NO_AGENDA_TEXT });
    expect(r.source).not.toBe("Agenda");
    expect(needsLeadFor(r)).toBe("equipe");
    expect(decideReply("tem vaga amanhã?", [], k, s).text).not.toContain("naya.test/agendar");
  });
  it("em inglês, o pedido de horário também vai para a equipe, no idioma do cliente", () => {
    const r = decideReply("I want to book an appointment", [], k, { ...s, aiAvailable: false });
    expect(r).toMatchObject({ layer: "equipe", handoff: true, language: "en" });
    expect(r.text).toMatch(/team/);
  });
  it("com a agenda ligada tudo segue como antes", () => {
    const on = { ...k, agendaOff: false };
    expect(menuKeys(on, s)).toContain("agendar");
    expect(decideReply("quero marcar um horário", [], on, s)).toMatchObject({ layer: "dados", source: "Agenda" });
    expect(decideReply("quanto custa a limpeza de pele?", [], on, s).text).toContain("Para agendar:");
  });
  it("a IA recebe a ordem de não oferecer nem marcar horário (e nenhum link)", () => {
    const off = buildInstructions(k, "pt", "");
    expect(off).toContain("NÃO agenda pela conversa");
    expect(off).not.toContain("Link de agendamento");
    const on = buildInstructions({ ...k, agendaOff: false }, "pt", "");
    expect(on).toContain("Não confirme agendamentos você mesmo");
    expect(on).toContain("Link de agendamento: https://naya.test/agendar/studio");
  });
});

describe("Instagram leva para o WhatsApp", () => {
  it("só dígitos válidos viram link", () => {
    expect(whatsappDigits("+55 11 98765-4321")).toBe("5511987654321");
    expect(whatsappDigits("WhatsApp")).toBeNull();
    expect(whatsappDigits("123")).toBeNull();
    expect(whatsappLink("5511987654321")).toBe("https://wa.me/5511987654321");
  });
  it("vale no Instagram, só para pedido de equipe (não para a passagem por falta de resposta) e nunca no WhatsApp", () => {
    expect(instagramToWhatsapp("instagram", { handoff: true })).toBe(true);
    expect(instagramToWhatsapp("instagram", { handoff: true, unanswered: true })).toBe(false);
    expect(instagramToWhatsapp("instagram", { handoff: false })).toBe(false);
    expect(instagramToWhatsapp("whatsapp", { handoff: true })).toBe(false);
    expect(instagramToWhatsapp("whatsapp_gateway", { handoff: true })).toBe(false);
    expect(instagramToWhatsappText("https://wa.me/5511987654321")).toContain("https://wa.me/5511987654321");
  });
  it("link do negócio: canal oficial pelo nome; gateway pelo número que o gateway informa; sem WhatsApp conectado, nada", async () => {
    const db = createAdminClient();
    h.channels = [{ id: "a", kind: "whatsapp", name: "+55 11 98765-4321" }];
    expect(await loadCompanyWhatsappLink(db, "c1")).toBe("https://wa.me/5511987654321");
    h.channels = [{ id: "g", kind: "whatsapp_gateway", name: "WhatsApp (QR)" }];
    expect(await loadCompanyWhatsappLink(db, "c1")).toBeNull();
    h.gatewayPhone = "+55 21 91234-5678";
    expect(await loadCompanyWhatsappLink(db, "c1")).toBe("https://wa.me/5521912345678");
    h.channels = [];
    expect(await loadCompanyWhatsappLink(db, "c1")).toBeNull();
  });
});
