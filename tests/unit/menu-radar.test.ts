// Navegação: menu lateral com uma linha por item, na ordem aprovada (2026-10-03), áreas com coluna de seções (uma definição só, em
// src/lib/nav-areas.ts), cada seção só para quem tem a permissão dela, e o item da área levando à primeira seção que a pessoa pode ver.
import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
import { LINKS, childIsActive, hasAny, linkTarget, linkView } from "@/components/client-nav";
import { AREAS, ART_EDITOR_FULL_WIDTH, areaSections } from "@/lib/nav-areas";

const base = "/c/x";
const kids = areaSections("radar");
const active = (path: string, aba: string | null = null, k = kids) => k.filter((c) => childIsActive(k, c, path, base, aba)).map((c) => c.label);

describe("menu lateral", () => {
  it("ordem aprovada: Dashboard, Conversas, Radar, Cérebro da IA, Agenda, Marketing Digital, Máquinas, Satisfação, Questionários, Relatórios, Naya via MCP, Configurações", () => {
    expect(LINKS.filter((l) => !l.unless).map((l) => l.label)).toEqual([
      "Dashboard", "Conversas", "Radar", "Cérebro da IA", "Agenda", "Marketing Digital", "Máquinas", "Satisfação", "Questionários", "Relatórios", "Naya via MCP", "Configurações",
    ]);
  });
  it("só Radar, Cérebro da IA, Marketing Digital e Satisfação são áreas com seções (Configurações tem as suas na própria página); o resto é tela única", () => {
    expect(LINKS.filter((l) => l.area).map((l) => l.label)).toEqual(["Radar", "Cérebro da IA", "Marketing Digital", "Satisfação"]);
    expect(Object.keys(AREAS).sort()).toEqual(["cerebro", "marketing", "radar", "satisfacao"]);
  });
  it("o item da área leva à primeira seção que a pessoa pode ver", () => {
    const radar = LINKS.find((l) => l.label === "Radar")!;
    expect(linkTarget(radar, ["*"])).toBe("/radar");
    expect(linkTarget(radar, ["clientes"])).toBe("/contatos"); // sem a permissão do Radar, cai em Contatos
    expect(linkTarget(LINKS.find((l) => l.label === "Marketing Digital")!, ["campanhas"])).toBe("/campanhas/criador");
    expect(linkTarget(LINKS.find((l) => l.label === "Agenda")!, ["agenda"])).toBe("/agenda");
  });
  it("Naya via MCP continua destacado, com uma linha de descrição; Dashboard nunca é área", () => {
    const mcp = LINKS.find((l) => l.href === "/conectores")!;
    expect(mcp.label).toBe("Naya via MCP"); expect(mcp.hint).toMatch(/Claude/); expect(mcp.perm).toBe("conectores");
    expect(LINKS.find((l) => l.label === "Dashboard")!.area).toBeUndefined();
  });
  it("o Chat da equipe só aparece solto para quem não tem Conversas", () => {
    expect(LINKS.find((l) => l.href === "/equipe")!.unless).toBe("conversas");
  });
  it("Questionários é tela única, visível com qualquer uma das duas permissões do módulo", () => {
    const qq = LINKS.find((l) => l.label === "Questionários")!;
    expect(qq.href).toBe("/questionarios"); expect(qq.area).toBeUndefined();
    expect(hasAny(["questionarios_respostas"], qq.perm)).toBe(true); expect(hasAny(["conversas"], qq.perm)).toBe(false);
  });
});

describe("Radar", () => {
  it("5 seções em 2 grupos (Clientes e Equipe), sem Pendências nem Modelos (R4: foram para Marketing Digital)", () => {
    expect(AREAS.radar.groups.map((g) => g.title)).toEqual(["Clientes", "Equipe"]);
    expect(kids.map((c) => c.label)).toEqual(["Visão geral", "Contatos", "Etiquetas", "Funil", "Lembretes da equipe"]);
  });
  it("acende só a seção da tela atual", () => {
    expect(active(`${base}/radar`)).toEqual(["Visão geral"]);
    expect(active(`${base}/radar`, "listas")).toEqual(["Visão geral"]);
    expect(active(`${base}/radar`, "funil")).toEqual(["Funil"]);
    expect(active(`${base}/radar`, "fila")).toEqual(["Lembretes da equipe"]);
    expect(active(`${base}/radar`, "modelos")).toEqual(["Visão geral"]); // o endereço antigo redireciona para Marketing Digital
    expect(active(`${base}/campanhas/modelos`)).toEqual([]); // é do Marketing Digital
    expect(active(`${base}/contatos`)).toEqual(["Contatos"]);
    expect(active(`${base}/contatos/abc-123`)).toEqual(["Contatos"]); // ficha do contato
    expect(active(`${base}/contatos/mesclar`)).toEqual(["Contatos"]);
    expect(active(`${base}/contatos/etiquetas`)).toEqual(["Etiquetas"]);
    expect(active(`${base}/agenda`)).toEqual([]);
  });
  it("cada seção respeita a permissão: radar → Radar; clientes → Contatos e Etiquetas", () => {
    const see = (perms: string[]) => kids.filter((c) => hasAny(perms, c.perm)).map((c) => c.label);
    expect(see(["*"])).toHaveLength(5);
    expect(see(["clientes"])).toEqual(["Contatos", "Etiquetas"]);
    expect(see(["radar"])).toEqual(["Visão geral", "Funil", "Lembretes da equipe"]);
    const radar = LINKS.find((l) => l.label === "Radar")!;
    expect(hasAny(["clientes"], radar.perm)).toBe(true); expect(hasAny(["radar"], radar.perm)).toBe(true); expect(hasAny(["agenda"], radar.perm)).toBe(false);
  });
});

describe("demais áreas", () => {
  it("Satisfação: Visão geral, Pesquisas, Respostas (a mais específica acende)", () => {
    const k = areaSections("satisfacao");
    expect(k.map((c) => c.label)).toEqual(["Visão geral", "Pesquisas", "Respostas"]);
    expect(active(`${base}/nps`, null, k)).toEqual(["Visão geral"]);
    expect(active(`${base}/nps/pesquisas/abc/resultados`, null, k)).toEqual(["Pesquisas"]);
    expect(active(`${base}/nps/respostas/abc`, null, k)).toEqual(["Respostas"]);
  });
  it("Marketing Digital, em dois grupos (Envios e Conteúdo): Campanhas, Fila de envios, E-mail Marketing, Indicações | Criador de artes, Textos e copys, Modelos do WhatsApp", () => {
    const k = areaSections("marketing");
    expect(k.map((c) => c.label)).toEqual(["Campanhas", "Fila de envios", "E-mail Marketing", "Indicações", "Criador de artes", "Textos e copys", "Modelos do WhatsApp"]);
    expect(AREAS.marketing.groups.map((g) => g.title)).toEqual(["Envios", "Conteúdo"]);
    expect(k.map((c) => c.href)).toEqual(["/campanhas/criador", "/campanhas/fila", "/campanhas/email-marketing", "/campanhas/indicacoes", "/campanhas/artes", "/campanhas/legendas", "/campanhas/modelos"]);
  });
  it("Cérebro: Visão geral, Aprendizado, Perguntas e respostas, Treinar a Naya (Testar a Naya dentro; Documentos fora) — sem a palavra Questionário", () => {
    const k = areaSections("cerebro");
    expect(k.map((x) => x.label)).toEqual(["Visão geral", "Aprendizado", "Perguntas e respostas", "Treinar a Naya"]);
    expect(k.some((x) => /question/i.test(x.label))).toBe(false);
    expect(active(`${base}/cerebro`, null, k)).toEqual(["Visão geral"]);
    expect(active(`${base}/cerebro/questionario`, null, k)).toEqual(["Treinar a Naya"]);
    expect(active(`${base}/cerebro/prova`, null, k)).toEqual(["Treinar a Naya"]);
  });
});

describe("todas as seções e itens apontam para telas que existem (os endereços não mudaram)", () => {
  it("cada caminho tem a sua page.tsx", async () => {
    const { existsSync } = await import("node:fs");
    const paths = [...LINKS.map((l) => l.href), ...Object.keys(AREAS).flatMap((k) => areaSections(k as keyof typeof AREAS).map((s) => s.href))].map((h) => h.split("?")[0]);
    const missing = [...new Set(paths)].filter((p) => !existsSync(`src/app/c/[slug]${p}/page.tsx`));
    expect(missing).toEqual([]);
  });
});

describe("editor de arte usa a largura toda", () => {
  it("só o editor de uma arte e o usar um modelo escondem a coluna; a lista, Meus modelos e as outras seções mantêm", () => {
    const full = (p: string) => new RegExp(ART_EDITOR_FULL_WIDTH).test(p);
    expect(full("/campanhas/artes/479b66e6-3124-40d2-b412-4ffb446026cb")).toBe(true);
    expect(full("/campanhas/artes/modelo/n-promocao")).toBe(true); // usar um modelo (prévia ao lado)
    for (const p of ["/campanhas/artes", "/campanhas/artes/modelos", "/campanhas/artes/modelo", "/campanhas/artes/modelo/a/b", "/campanhas/criador", "/campanhas/indicacoes", "/campanhas/legendas"]) expect(full(p), p).toBe(false);
  });
});

describe("Radar desligado: o item do menu vira Contatos", () => {
  const radar = LINKS.find((l) => l.label === "Radar")!;
  it("com a permissão do Radar, o item se chama Radar e leva à Visão geral", () => {
    expect(linkView(radar, ["radar", "clientes"])).toEqual({ label: "Radar", icon: "radar" });
    expect(linkView(radar, ["*"])).toEqual({ label: "Radar", icon: "radar" });
  });
  it("sem a permissão do Radar (módulo desligado), o item se chama Contatos e leva a Contatos", () => {
    expect(linkView(radar, ["clientes", "conversas"])).toEqual({ label: "Contatos", icon: "contatos" });
    expect(linkTarget(radar, ["clientes", "conversas"])).toBe("/contatos");
  });
  it("os outros itens não mudam de nome", () => {
    for (const l of LINKS.filter((x) => x.area !== "radar")) expect(linkView(l, ["clientes"]).label).toBe(l.label);
  });
});
