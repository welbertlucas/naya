// F57, fase 1 (telas): quem lê a lista de contatos e o Dashboard. Regra só de interface (o banco segue por empresa até a fase 2).
// Decisões do dono (23/10/2026): contatos = clientes, conversas, agenda, radar ou campanhas; Dashboard = ao menos uma permissão operacional;
// Marketing continua vendo atendimento; "sem permissões" não vê nenhum dos dois.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
import { LINKS, hasAny } from "@/components/client-nav";
import { PROFILE_PRESETS } from "@/lib/profiles";
import { CONTACT_READ_PERMS, DASHBOARD_PERMS, canReadContacts, canSeeDashboard } from "@/lib/read-access";

const preset = (name: string) => PROFILE_PRESETS.find((p) => p.name === name)!.perms;
const src = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("F57 fase 1: quem lê Contatos", () => {
  it("dono e equipe Naya (\"*\") leem", () => expect(canReadContacts(["*"])).toBe(true));
  it.each(["Gerente", "Atendente", "Recepção", "Profissional", "Marketing"])("o perfil %s lê (usa o contato no seu fluxo)", (nome) => {
    expect(canReadContacts(preset(nome))).toBe(true);
  });
  it("perfil sem permissões e perfil só com permissões que não usam o contato não leem", () => {
    expect(canReadContacts([])).toBe(false);
    for (const p of ["nps", "relatorios", "cerebro", "configuracoes", "equipe", "exportar_dados", "automacoes", "questionarios", "catalogo"]) {
      expect(canReadContacts([p]), p).toBe(false);
    }
  });
  it.each([...CONTACT_READ_PERMS])("cada permissão da lista (%s) sozinha libera", (p) => expect(canReadContacts([p])).toBe(true));
});

describe("F57 fase 1: quem vê o Dashboard", () => {
  it("dono e equipe Naya veem", () => expect(canSeeDashboard(["*"])).toBe(true));
  it.each(["Gerente", "Atendente", "Recepção", "Profissional", "Marketing"])("o perfil %s vê (Marketing continua vendo atendimento)", (nome) => {
    expect(canSeeDashboard(preset(nome))).toBe(true);
  });
  it("perfil sem permissões não vê", () => expect(canSeeDashboard([])).toBe(false));
  it("permissões de gestão sozinhas (configurações, equipe, exportar, cérebro, máquinas) não bastam", () => {
    for (const p of ["configuracoes", "equipe", "exportar_dados", "cerebro", "automacoes", "catalogo", "conectores", "excluir_contatos"]) {
      expect(canSeeDashboard([p]), p).toBe(false);
    }
  });
  it.each([...DASHBOARD_PERMS])("cada permissão operacional (%s) sozinha libera", (p) => expect(canSeeDashboard([p])).toBe(true));
});

describe("F57 fase 1: menu e telas usam a mesma regra", () => {
  it("o item Dashboard do menu some para quem a tela negaria, e aparece para quem ela libera", () => {
    const dash = LINKS.find((l) => l.label === "Dashboard")!;
    for (const perms of [[], ["configuracoes"], ["equipe", "exportar_dados"], ["*"], preset("Recepção"), preset("Marketing"), preset("Profissional")]) {
      expect(hasAny(perms, dash.perm), perms.join(",")).toBe(canSeeDashboard(perms));
    }
  });
  it("o layout de Contatos e a página do Dashboard aplicam a regra e mostram 'sem acesso' (NoAccess)", () => {
    const layout = src("src/app/c/[slug]/contatos/layout.tsx");
    expect(layout).toMatch(/canReadContacts\(perms\)/); expect(layout).toMatch(/<NoAccess area="Contatos"/);
    const page = src("src/app/c/[slug]/page.tsx");
    expect(page).toMatch(/canSeeDashboard\(perms\)/); expect(page).toMatch(/<NoAccess area="Dashboard"/);
  });
  it("o gate do Dashboard vem ANTES de qualquer consulta de métricas (sem acesso, nada é buscado)", () => {
    const page = src("src/app/c/[slug]/page.tsx");
    const gate = page.indexOf("canSeeDashboard(perms)");
    expect(gate).toBeGreaterThan(0);
    for (const call of ["panelCompare(", "serviceDashboard(", "npsReport(", "alerts("]) expect(page.indexOf(call, page.indexOf("export default async function")), call).toBeGreaterThan(gate);
  });
  it("os cartões de Agenda e de Satisfação seguem a permissão da área", () => {
    const page = src("src/app/c/[slug]/page.tsx");
    expect(page).toMatch(/!hasPerm\(perms, "agenda"\)/); // sem a permissão da Agenda, some como com o módulo desligado
    expect(page).toMatch(/const canNps = hasPerm\(perms, "nps"\)/); expect(page).toMatch(/\{canNps && <Card title="Satisfação \(NPS\)"/);
  });
});

// F57, fase 3 (telas): o endereço /conversas não mostra mais as conversas a quem não tem a permissão "conversas" (antes só o menu escondia).
describe("F57 fase 3: Conversas só com a permissão", () => {
  const layout = src("src/app/c/[slug]/conversas/layout.tsx");
  it("o layout de Conversas bloqueia quem não tem \"conversas\"", () => {
    expect(layout).toMatch(/if \(!hasPerm\(await myPerms\(client\.id\), "conversas"\)\) return <NoAccess area="Conversas" \/>/);
  });
  it.each(["Profissional", "Marketing"])("o perfil %s não tem \"conversas\" (vê \"sem acesso\")", (nome) => {
    expect(preset(nome).includes("conversas")).toBe(false);
  });
  it("ficha do contato, Agenda e Dashboard só mostram o atalho para Conversas a quem pode abrir", () => {
    expect(src("src/app/c/[slug]/contatos/[id]/page.tsx")).toMatch(/const canChat = hasPerm\(perms, "conversas"\)/);
    expect(src("src/app/c/[slug]/contatos/[id]/page.tsx")).toMatch(/!merged && canChat && <Link/);
    expect(src("src/app/c/[slug]/agenda/page.tsx")).toMatch(/\{canChat && convByContact\.has/);
    expect(src("src/app/c/[slug]/page.tsx")).toMatch(/waiting\.length > 0 && hasPerm\(perms, "conversas"\)/);
  });
});
