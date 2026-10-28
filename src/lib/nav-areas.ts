// Navegação do painel: UMA definição só para o menu lateral, a coluna de seções de cada área e a busca do menu.
// Item simples = uma tela. Área = uma linha no menu lateral (sem submenu); dentro da página, uma coluna de seções (computador) ou abas (celular),
// com títulos de grupo quando passa de 5 seções — o mesmo padrão de Configurações. Os endereços das telas não mudam.
export type AreaSection = { href: string; label: string; perm?: string | string[]; also?: string[] }; // "also": outros caminhos que acendem a seção
export type AreaGroup = { title?: string; items: AreaSection[] };
export type AreaKey = "radar" | "cerebro" | "marketing" | "satisfacao";

export const AREAS: Record<AreaKey, { label: string; groups: AreaGroup[] }> = {
  radar: {
    label: "Radar",
    groups: [
      { title: "Clientes", items: [
        { href: "/radar", label: "Visão geral", perm: "radar" },
        { href: "/contatos", label: "Contatos", perm: "clientes" },
        { href: "/contatos/etiquetas", label: "Etiquetas", perm: "clientes" },
        { href: "/radar?aba=funil", label: "Funil", perm: "radar" },
      ] },
      { title: "Equipe", items: [
        { href: "/radar?aba=fila", label: "Lembretes da equipe", perm: "radar" },
      ] },
    ],
  },
  cerebro: {
    label: "Cérebro da IA",
    groups: [{ items: [
      { href: "/cerebro", label: "Visão geral" },
      { href: "/cerebro/aprendizado", label: "Aprendizado" },
      { href: "/cerebro/perguntas", label: "Perguntas e respostas" },
      // Entrevista, Dados do negócio e Testar a Naya (abas dentro da página). Documentos antigos: só leitura, fora do menu.
      { href: "/cerebro/entrevista", label: "Treinar a Naya", also: ["/cerebro/questionario", "/cerebro/prova"] },
    ] }],
  },
  marketing: {
    label: "Marketing Digital",
    groups: [
      { title: "Envios", items: [
        { href: "/campanhas/criador", label: "Campanhas" },
        { href: "/campanhas/fila", label: "Fila de envios" },
        { href: "/campanhas/cobrancas", label: "Cobranças" },
        { href: "/campanhas/email-marketing", label: "E-mail Marketing" },
        { href: "/campanhas/indicacoes", label: "Indicações" },
      ] },
      { title: "Conteúdo", items: [
        { href: "/campanhas/artes", label: "Criador de artes" },
        { href: "/campanhas/legendas", label: "Textos e copys" },
        { href: "/campanhas/modelos", label: "Modelos do WhatsApp" },
      ] },
    ],
  },
  satisfacao: {
    label: "Satisfação",
    groups: [{ items: [
      { href: "/nps", label: "Visão geral" },
      { href: "/nps/pesquisas", label: "Pesquisas" },
      { href: "/nps/respostas", label: "Respostas" },
    ] }],
  },
};
// Telas de trabalho que usam a largura toda, sem a coluna de seções (cada uma tem o seu "voltar"). Caminho sem o /c/<empresa>.
// Editor de uma arte (/campanhas/artes/<id>): formulário + prévia de 460px lado a lado; com a coluna o formulário ficava com ~225px em 1280px.
// Usar um modelo (/campanhas/artes/modelo/<id>): formulário + prévia de 360px lado a lado, mesmo caso. Cada uma tem o seu "voltar".
// A lista de artes e "Meus modelos" continuam com a coluna.
export const ART_EDITOR_FULL_WIDTH = "^/campanhas/artes/(modelo/[^/]+|(?!modelos?$)[^/]+)$";

export const areaSections = (k: AreaKey) => AREAS[k].groups.flatMap((g) => g.items);

export const hasAny = (perms: string[], perm?: string | string[]) => !perm || perms.includes("*") || [perm].flat().some((x) => perms.includes(x));

// Qual seção está acesa. Uma seção acende pelo caminho e, quando o endereço dela tem ?aba=, também pela aba (Radar). Entre seções com caminhos
// que começam igual (/contatos e /contatos/etiquetas; /nps e /nps/pesquisas), vale a mais específica; /radar sem aba é a Visão geral.
const splitHref = (h: string) => { const [path, q = ""] = h.split("?"); return { path, aba: new URLSearchParams(q).get("aba") }; };
export const childIsActive = (siblings: { href: string; also?: string[] }[], c: { href: string; also?: string[] }, pathname: string, base: string, aba: string | null) => {
  const me = splitHref(c.href);
  const under = (path: string) => pathname === base + path || pathname.startsWith(`${base}${path}/`);
  if ((c.also ?? []).some(under)) return true;
  if (!under(me.path)) return false;
  if (siblings.some((o) => [splitHref(o.href).path, ...(o.also ?? [])].some((p) => p.length > me.path.length && p.startsWith(`${me.path}/`) && under(p)))) return false;
  const tabs = siblings.filter((o) => splitHref(o.href).path === me.path && splitHref(o.href).aba);
  if (tabs.length) return me.aba ? aba === me.aba : !tabs.some((o) => splitHref(o.href).aba === aba);
  return true;
};
