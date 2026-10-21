// O layout real do painel (renderizado no servidor, com os dados e os componentes pesados simulados): o relógio fica ANTES do sino, só na
// barra clara do computador (depois da previsão), com o fuso da empresa. A barra escura do celular não tem relógio, só a previsão: abaixo de 640px na
// primeira linha (antes do sino) e, a partir de 640px, na linha da busca.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ timezone: "America/Sao_Paulo", weather: true }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/c/emp-a" }));
vi.mock("@/components/client-nav", () => ({ ClientNav: () => null, DesktopSidebar: () => null, MobileMenu: () => null }));
vi.mock("@/components/new-message-sound", () => ({ NewMessageSound: () => null }));
vi.mock("@/components/profile-menu", async () => { const { createElement } = await import("react"); return { ProfileMenu: () => createElement("div", { "data-profile": "" }) }; });
vi.mock("@/components/weather-slot", async () => { const { createElement } = await import("react"); return { WeatherSlot: ({ compact, top }: { compact?: boolean; top?: boolean }) => (h.weather ? createElement("div", { "data-weather": top ? "top" : compact ? "compact" : "full" }) : null) }; });
vi.mock("@/components/onboarding-slot", () => ({ OnboardingSlot: () => null }));
vi.mock("@/components/alerts-slot", async () => { const { createElement } = await import("react"); return { AlertsSlot: () => createElement("div", { "data-bell": "" }) }; });
vi.mock("@/components/command-bar", async () => { const { createElement } = await import("react"); return { CommandBar: ({ trailing }: { trailing?: React.ReactNode }) => createElement("div", { "data-command": "" }, trailing) }; });
vi.mock("@/app/c/[slug]/view-as-actions", () => ({ setViewAs: async () => undefined }));
vi.mock("@/lib/metrics", () => ({ waitingReply: async () => [] }));
vi.mock("@/lib/data", () => ({
  getClientBySlug: async () => ({ id: "emp-a", slug: "emp-a", name: "Empresa A", segment: "estetica", city: "São Paulo", demo: false, timezone: h.timezone }),
  getUser: async () => ({ id: "u1", user_metadata: {} }),
  hasPerm: () => true, isStaff: async () => false, myPerms: async () => ["*"], realPerms: async () => ["*"], viewAs: async () => null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "limit"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data: table === "client_settings" ? { weather_enabled: h.weather } : null });
      c.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [] }).then(ok);
      return c;
    },
    rpc: async () => ({ data: [] }),
  }),
}));

import ClientLayout from "@/app/c/[slug]/layout";

const render = async () => renderToStaticMarkup(await ClientLayout({ children: createElement("main", { id: "conteudo" }), params: Promise.resolve({ slug: "emp-a" }) } as never));
const pos = (html: string, needle: string | RegExp, from = 0) => {
  const rest = html.slice(from);
  const i = typeof needle === "string" ? rest.indexOf(needle) : rest.search(needle);
  return i === -1 ? -1 : i + from;
};

beforeEach(() => { h.timezone = "America/Sao_Paulo"; h.weather = true; });

describe("relógio no cabeçalho do painel", () => {
  it("aparece só na barra clara do computador, e não na barra escura do celular", async () => {
    const html = await render();
    expect((html.match(/data-header-clock=/g) ?? []).length).toBe(1);
    const header = pos(html, "<header");
    const headerEnd = pos(html, "</header>", header);
    const clock = pos(html, "data-header-clock", 0);
    expect(clock).toBeGreaterThan(headerEnd); // depois de toda a barra escura
  });

  it("computador: previsão, depois o relógio, depois o sino", async () => {
    const html = await render();
    const desktop = pos(html, "sticky top-0 z-20 hidden");
    expect(desktop).toBeGreaterThan(-1);
    const weather = pos(html, "data-weather", desktop);
    const clock = pos(html, "data-header-clock", desktop);
    const bell = pos(html, "data-bell", desktop);
    expect(weather).toBeGreaterThan(-1);
    expect(weather).toBeLessThan(clock);
    expect(clock).toBeLessThan(bell);
  });

  it("celular: a barra escura tem sino e perfil (sem relógio) e a previsão da linha da busca vem depois deles", async () => {
    const html = await render();
    const header = pos(html, "<header");
    const headerEnd = pos(html, "</header>", header);
    const bell = pos(html, "data-bell", header);
    const profile = pos(html, "data-profile", header);
    expect(bell).toBeGreaterThan(-1);
    expect(bell).toBeLessThan(profile);
    expect(html.slice(header, headerEnd)).not.toContain("data-header-clock");
    expect(pos(html, 'data-weather="compact"', header)).toBeGreaterThan(profile);
  });

  it("usa o fuso da empresa", async () => {
    h.timezone = "America/Manaus";
    const html = await render();
    expect((html.match(/data-timezone="America\/Manaus"/g) ?? []).length).toBe(1);
  });

  it("computador: a previsão (versão completa) e os dois sinos continuam onde estavam", async () => {
    const html = await render();
    expect((html.match(/data-weather="full"/g) ?? []).length).toBe(1);
    expect((html.match(/data-bell=/g) ?? []).length).toBe(2);
    expect(html).toContain('id="conteudo"');
  });

  it("celular: a previsão compacta fica na linha da busca, depois do campo e dentro da barra escura", async () => {
    const html = await render();
    expect((html.match(/data-weather="compact"/g) ?? []).length).toBe(1);
    const header = pos(html, "<header");
    const headerEnd = pos(html, "</header>", header);
    const command = pos(html, "data-command", header);
    const weather = pos(html, 'data-weather="compact"', header);
    expect(command).toBeGreaterThan(-1);
    expect(weather).toBeGreaterThan(command);
    expect(weather).toBeLessThan(headerEnd);
    // e fica depois do relógio, do sino e do perfil (que estão na primeira linha)
    expect(weather).toBeGreaterThan(pos(html, "data-profile", header));
  });

  it("celular (abaixo de 640px): a previsão da primeira linha vem antes do sino, do perfil e da busca", async () => {
    const html = await render();
    expect((html.match(/data-weather="top"/g) ?? []).length).toBe(1);
    const header = pos(html, "<header");
    const top = pos(html, 'data-weather="top"', header);
    expect(top).toBeGreaterThan(-1);
    expect(top).toBeLessThan(pos(html, "data-bell", header));
    expect(top).toBeLessThan(pos(html, "data-profile", header));
    expect(top).toBeLessThan(pos(html, "data-command", header));
    expect(html.slice(pos(html, 'data-weather="top"', header) - 40, top)).toContain("sm:hidden"); // some a partir de 640px
  });

  it("previsão desligada nas configurações: some nas duas barras", async () => {
    h.weather = false;
    const html = await render();
    expect(html).not.toContain("data-weather=");
    expect(html).not.toContain("animate-pulse"); // nem o bloco de espera
  });
});
