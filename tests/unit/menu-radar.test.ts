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

describe("menu: grupos expansíveis aprovados", () => {
  const groups = LINKS.filter((l) => l.children).map((l) => l.label);
  it("só Radar, Marketing Digital, Satisfação (NPS) e Cérebro da IA são expansíveis; o resto é acesso direto", () => {
    expect(groups).toEqual(["Radar", "Marketing Digital", "Satisfação (NPS)", "Cérebro da IA"]);
    for (const l of ["Dashboard", "Conversas", "Agenda", "Relatórios", "Naya via MCP", "Máquinas", "Configurações"]) expect(LINKS.find((x) => x.label === l)?.children).toBeUndefined();
  });
  it("Radar mantém as 6 seções separadas (Fila e Modelos não se juntam) e ainda não tem Pendências", () => {
    expect(kids.map((c) => c.label)).toEqual(["Visão geral", "Contatos", "Etiquetas", "Funil", "Fila de mensagens", "Modelos de mensagem"]);
    expect(kids.some((c) => /pend/i.test(c.label))).toBe(false);
  });
  it("Satisfação mantém o nome e as 3 seções", () => {
    const s = LINKS.find((l) => l.label === "Satisfação (NPS)")!;
    expect(s.children!.map((c) => c.label)).toEqual(["Visão geral", "Pesquisas", "Respostas"]);
  });
  it("Marketing Digital: Campanhas, E-mail Marketing, Criador de artes, Textos e copys, Indicações", () => {
    const m = LINKS.find((l) => l.label === "Marketing Digital")!;
    expect(m.children!.map((c) => c.label)).toEqual(["Campanhas", "E-mail Marketing", "Criador de artes", "Textos e copys", "Indicações"]);
    expect(m.children!.map((c) => c.href)).toEqual(["/campanhas/criador", "/campanhas/email-marketing", "/campanhas/artes", "/campanhas/legendas", "/campanhas/indicacoes"]);
  });
  it("Cérebro: Visão geral, Aprendizado, Perguntas e respostas, Treinar a Naya (com Testar a Naya dentro; Documentos antigos só para leitura, fora do menu) — sem a palavra Questionário", () => {
    const c = LINKS.find((l) => l.label === "Cérebro da IA")!;
    expect(c.children!.map((x) => x.label)).toEqual(["Visão geral", "Aprendizado", "Perguntas e respostas", "Treinar a Naya"]);
    expect(c.children!.some((x) => /question/i.test(x.label))).toBe(false);
    const ck = c.children!;
    const on = (path: string) => ck.filter((x) => childIsActive(ck, x, `${base}${path}`, base, null)).map((x) => x.label);
    expect(on("/cerebro")).toEqual(["Visão geral"]);
    expect(on("/cerebro/aprendizado")).toEqual(["Aprendizado"]);
    expect(on("/cerebro/entrevista")).toEqual(["Treinar a Naya"]);
    expect(on("/cerebro/questionario")).toEqual(["Treinar a Naya"]); // Dados do negócio
    expect(on("/cerebro/prova")).toEqual(["Treinar a Naya"]); // Testar a Naya
  });
  it("Questionários é um menu simples (sem submenu), visível com qualquer uma das duas permissões do módulo", () => {
    const qq = LINKS.find((l) => l.label === "Questionários")!;
    expect(qq.href).toBe("/questionarios"); expect(qq.children).toBeUndefined();
    expect(qq.perm).toEqual(["questionarios", "questionarios_respostas"]);
    expect(hasAny(["questionarios_respostas"], qq.perm)).toBe(true); expect(hasAny(["conversas"], qq.perm)).toBe(false);
  });
});
