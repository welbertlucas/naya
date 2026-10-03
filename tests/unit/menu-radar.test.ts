// Menu principal: Radar como módulo de relacionamento (Visão geral, Contatos, Etiquetas, Funil, Fila, Modelos), MCP com destaque
// próprio, e cada seção só para quem tem a permissão dela.
import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
import { LINKS, childIsActive, hasAny } from "@/components/client-nav";

const radar = LINKS.find((l) => l.label === "Radar")!;
const kids = radar.children!;
const base = "/c/x";
const active = (path: string, aba: string | null = null) => kids.filter((c) => childIsActive(kids, c, path, base, aba)).map((c) => c.label);

describe("menu: Radar", () => {
  it("Contatos já não é item solto: é seção do Radar", () => {
    expect(LINKS.find((l) => l.label === "Contatos")).toBeUndefined();
    expect(kids.map((c) => c.label)).toEqual(["Visão geral", "Contatos", "Etiquetas", "Funil", "Fila de mensagens", "Modelos de mensagem"]);
  });
  it("acende só a seção da tela atual", () => {
    expect(active(`${base}/radar`)).toEqual(["Visão geral"]);
    expect(active(`${base}/radar`, "listas")).toEqual(["Visão geral"]);
    expect(active(`${base}/radar`, "funil")).toEqual(["Funil"]);
    expect(active(`${base}/radar`, "fila")).toEqual(["Fila de mensagens"]);
    expect(active(`${base}/radar`, "modelos")).toEqual(["Modelos de mensagem"]);
    expect(active(`${base}/contatos`)).toEqual(["Contatos"]);
    expect(active(`${base}/contatos/abc-123`)).toEqual(["Contatos"]); // ficha do contato
    expect(active(`${base}/contatos/etiquetas`)).toEqual(["Etiquetas"]);
    expect(active(`${base}/agenda`)).toEqual([]);
  });
  it("cada seção respeita a permissão: radar → Radar; clientes → Contatos e Etiquetas", () => {
    const see = (perms: string[]) => kids.filter((c) => hasAny(perms, c.perm)).map((c) => c.label);
    expect(see(["*"])).toHaveLength(6);
    expect(see(["clientes"])).toEqual(["Contatos", "Etiquetas"]);
    expect(see(["radar"])).toEqual(["Visão geral", "Funil", "Fila de mensagens", "Modelos de mensagem"]);
    expect(see(["agenda"])).toEqual([]);
    // o grupo aparece com qualquer uma das duas permissões
    expect(hasAny(["clientes"], radar.perm)).toBe(true); expect(hasAny(["radar"], radar.perm)).toBe(true); expect(hasAny(["agenda"], radar.perm)).toBe(false);
  });
});

describe("menu: MCP e Chat da equipe", () => {
  it("Naya via MCP continua no menu principal, com uma linha de descrição", () => {
    const mcp = LINKS.find((l) => l.href === "/conectores")!;
    expect(mcp.label).toBe("Naya via MCP"); expect(mcp.hint).toMatch(/Claude/); expect(mcp.perm).toBe("conectores");
  });
  it("o Chat da equipe só aparece solto para quem não tem Conversas", () => {
    const team = LINKS.find((l) => l.href === "/equipe")!;
    expect(team.unless).toBe("conversas");
  });
});
