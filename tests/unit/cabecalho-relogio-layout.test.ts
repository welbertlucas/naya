// O layout real do painel (renderizado no servidor, com os dados e os componentes pesados simulados): o relógio fica ANTES do sino,
// na barra clara do computador (depois da previsão) e na barra escura do celular, com o fuso da empresa. Previsão e sino seguem como estavam.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ timezone: "America/Sao_Paulo" }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/c/emp-a" }));
vi.mock("@/components/client-nav", () => ({ ClientNav: () => null, DesktopSidebar: () => null, MobileMenu: () => null }));
vi.mock("@/components/new-message-sound", () => ({ NewMessageSound: () => null }));
vi.mock("@/components/profile-menu", async () => { const { createElement } = await import("react"); return { ProfileMenu: () => createElement("div", { "data-profile": "" }) }; });
vi.mock("@/components/weather-slot", async () => { const { createElement } = await import("react"); return { WeatherSlot: () => createElement("div", { "data-weather": "" }) }; });
vi.mock("@/components/onboarding-slot", () => ({ OnboardingSlot: () => null }));
vi.mock("@/components/alerts-slot", async () => { const { createElement } = await import("react"); return { AlertsSlot: () => createElement("div", { "data-bell": "" }) }; });
vi.mock("@/components/command-bar", async () => { const { createElement } = await import("react"); return { CommandBar: () => createElement("div", { "data-command": "" }) }; });
vi.mock("@/app/c/[slug]/view-as-actions", () => ({ setViewAs: async () => undefined }));
vi.mock("@/lib/metrics", () => ({ waitingReply: async () => [] }));
vi.mock("@/lib/data", () => ({
  getClientBySlug: async () => ({ id: "emp-a", slug: "emp-a", name: "Empresa A", segment: "estetica", city: "São Paulo", demo: false, timezone: h.timezone }),
  getUser: async () => ({ id: "u1", user_metadata: {} }),
  hasPerm: () => true, isStaff: async () => false, myPerms: async () => ["*"], realPerms: async () => ["*"], viewAs: async () => null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "limit"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data: null });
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

beforeEach(() => { h.timezone = "America/Sao_Paulo"; });

describe("relógio no cabeçalho do painel", () => {
  it("aparece nas duas barras: a clara do computador e a escura do celular", async () => {
    const html = await render();
    expect((html.match(/data-header-clock=/g) ?? []).length).toBe(2);
    expect(html).toContain('data-variant="light"');
    expect(html).toContain('data-variant="dark"');
  });

  it("computador: previsão, depois o relógio, depois o sino", async () => {
    const html = await render();
    const desktop = pos(html, "sticky top-0 z-20 hidden");
    expect(desktop).toBeGreaterThan(-1);
    const weather = pos(html, "data-weather", desktop);
    const clock = pos(html, 'data-variant="light"', desktop);
    const bell = pos(html, "data-bell", desktop);
    expect(weather).toBeGreaterThan(-1);
    expect(weather).toBeLessThan(clock);
    expect(clock).toBeLessThan(bell);
  });

  it("celular: o relógio vem antes do sino e do perfil", async () => {
    const html = await render();
    const header = pos(html, "<header");
    const clock = pos(html, 'data-variant="dark"', header);
    const bell = pos(html, "data-bell", header);
    const profile = pos(html, "data-profile", header);
    expect(clock).toBeGreaterThan(-1);
    expect(clock).toBeLessThan(bell);
    expect(bell).toBeLessThan(profile);
  });

  it("usa o fuso da empresa nas duas barras", async () => {
    h.timezone = "America/Manaus";
    const html = await render();
    expect((html.match(/data-timezone="America\/Manaus"/g) ?? []).length).toBe(2);
  });

  it("previsão e sino continuam onde estavam: uma previsão (só no computador) e dois sinos (computador e celular)", async () => {
    const html = await render();
    expect((html.match(/data-weather=/g) ?? []).length).toBe(1);
    expect((html.match(/data-bell=/g) ?? []).length).toBe(2);
    expect(html).toContain('id="conteudo"');
  });
});
