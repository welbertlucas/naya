"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ProfileMenu, type ProfileLinks, type ViewAsOptions } from "@/components/profile-menu";
import { ClaudeMarkIcon, MachineIcon } from "@/components/brand-icons";
import { areaSections, childIsActive, hasAny, type AreaKey } from "@/lib/nav-areas";
import { DASHBOARD_PERMS } from "@/lib/read-access";

const NAV_KEY = "naya_nav_collapsed";
const ICON = 20; // todos os ícones do menu têm o mesmo tamanho

// Ícone de cada item do menu: traço simples (não emoji), no mesmo estilo dos outros ícones do painel.
type IconName = "dashboard" | "conversas" | "equipe" | "radar" | "agenda" | "contatos" | "campanhas" | "nps" | "questionarios" | "cerebro" | "relatorios" | "conectores" | "automacoes" | "config";
function NavIcon({ name }: { name: IconName }) {
  const p = { width: ICON, height: ICON, viewBox: "0 0 20 20", fill: "none" as const, stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true as const, className: "shrink-0" };
  switch (name) {
    case "dashboard": return <svg {...p}><rect x="2.5" y="2.5" width="6.5" height="6.5" rx="1.3" /><rect x="11" y="2.5" width="6.5" height="6.5" rx="1.3" /><rect x="2.5" y="11" width="6.5" height="6.5" rx="1.3" /><rect x="11" y="11" width="6.5" height="6.5" rx="1.3" /></svg>;
    case "conversas": return <svg {...p}><path d="M17.5 10a7.5 7.5 0 0 1-11.15 6.54L3 17.5l1.1-3.3A7.5 7.5 0 1 1 17.5 10Z" /></svg>;
    case "equipe": return <svg {...p}><circle cx="7" cy="6.5" r="2.5" /><circle cx="14" cy="7.5" r="2" /><path d="M2.5 17c0-2.76 2-5 4.5-5s4.5 2.24 4.5 5M12.5 12.7c1.9.3 3.3 2.1 3.3 4.3" /></svg>;
    case "radar": return <svg {...p}><circle cx="10" cy="10" r="7.5" /><circle cx="10" cy="10" r="3.8" /><circle cx="10" cy="10" r=".8" fill="currentColor" /></svg>;
    case "agenda": return <svg {...p}><rect x="2.5" y="3.5" width="15" height="14" rx="2" /><path d="M2.5 8h15M6.5 2v3M13.5 2v3" /></svg>;
    case "contatos": return <svg {...p}><circle cx="10" cy="6.5" r="3.5" /><path d="M3 17c0-3.5 3-6 7-6s7 2.5 7 6" /></svg>;
    case "campanhas": return ( // megafone: divulgação para os clientes
      <svg width={ICON} height={ICON} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
        <path d="m3 11 18-5v12L3 14v-3z" />
        <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
      </svg>
    );
    case "nps": return <svg {...p} strokeLinejoin="round"><path d="M10 2.5l2.35 4.76 5.25.76-3.8 3.7.9 5.23L10 14.5l-4.7 2.45.9-5.23-3.8-3.7 5.25-.76L10 2.5Z" /></svg>;
    case "questionarios": return <svg {...p}><rect x="4" y="2.5" width="12" height="15" rx="2" /><path d="M7.5 2.5h5v2h-5zM7 9.5l1.6 1.6L12.5 7.5M7 14h6" /></svg>;
    case "cerebro": return (
      <svg width={ICON} height={ICON} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
        <path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z" />
        <path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z" />
        <path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4M17.6 6.5a3 3 0 0 0 .4-1.375M6 5.125a3 3 0 0 0 .4 1.375M3.5 10.9a4 4 0 0 1 .6-.4M19.9 10.5a4 4 0 0 1 .6.4M6 18a4 4 0 0 1-2-.5M20 17.5a4 4 0 0 1-2 .5" />
      </svg>
    );
    case "relatorios": return <svg {...p}><rect x="2.5" y="2.5" width="15" height="15" rx="2" /><path d="M6 13.5V9M10 13.5V6M14 13.5v-3" /></svg>;
    case "conectores": return <ClaudeMarkIcon size={ICON} />;
    case "automacoes": return <MachineIcon size={ICON} />; // foguete: máquina ligada, em ação
    case "config": return (
      <svg width={ICON} height={ICON} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
        <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
      </svg>
    );
  }
}

// Menu lateral do Naya. Uma linha por item, sem submenu: os itens simples abrem uma tela; as áreas (Radar, Cérebro da IA, Marketing Digital,
// Satisfação, Configurações) abrem a primeira seção que a pessoa pode ver e mostram as demais numa coluna dentro da página (src/lib/nav-areas.ts).
// "perm" pode ser uma lista; "match" = outros caminhos que acendem o item; "area" = as seções da área (decidem para onde o item leva).
type NavLink = { href: string; label: string; icon: IconName; perm?: string | string[]; unless?: string; match?: string[]; hint?: string; area?: AreaKey };
export const LINKS: NavLink[] = [
  { href: "", label: "Dashboard", icon: "dashboard", perm: [...DASHBOARD_PERMS], match: ["/atendimento"] }, // F57 fase 1: ao menos uma permissão operacional
  { href: "/conversas", label: "Conversas", icon: "conversas", perm: "conversas", match: ["/equipe"] },
  // O Chat da equipe mora dentro de Conversas (painel de canais). Só quem NÃO tem a permissão de conversas ainda o vê aqui, para não perder o acesso.
  { href: "/equipe", label: "Chat da equipe", icon: "equipe", unless: "conversas" },
  { href: "/radar", label: "Radar", icon: "radar", perm: ["radar", "clientes"], match: ["/radar", "/contatos"], area: "radar" },
  { href: "/cerebro", label: "Cérebro da IA", icon: "cerebro", perm: "cerebro", match: ["/cerebro"], area: "cerebro" },
  { href: "/agenda", label: "Agenda", icon: "agenda", perm: "agenda" },
  { href: "/campanhas", label: "Marketing Digital", icon: "campanhas", perm: "campanhas", match: ["/campanhas"], area: "marketing" },
  { href: "/maquinas", label: "Máquinas", icon: "automacoes", perm: "automacoes", match: ["/automacoes"] }, // um módulo só: tipos e filtros ficam dentro da página
  { href: "/nps", label: "Satisfação", icon: "nps", perm: "nps", match: ["/nps"], area: "satisfacao" },
  { href: "/questionarios", label: "Questionários", icon: "questionarios", perm: ["questionarios", "questionarios_respostas"] }, // Modelos, Respostas e Pendências ficam dentro da própria tela
  { href: "/relatorios", label: "Relatórios", icon: "relatorios", perm: "relatorios" },
  { href: "/conectores", label: "Naya via MCP", icon: "conectores", perm: "conectores", hint: "Conecte Claude e ChatGPT" }, // diferencial: destacado, com uma linha explicando
  { href: "/configuracoes", label: "Configurações", icon: "config", perm: "configuracoes" },
];
// Para onde o item leva: numa área, a primeira seção que a pessoa pode ver (ex.: quem só tem "clientes" cai em Contatos).
// Nome e ícone do item. Sem a permissão do Radar (ex.: módulo desligado na plataforma), a área só tem Contatos e Etiquetas: o item se chama
// "Contatos", com o ícone de contatos, para não prometer um Radar que a pessoa não vai encontrar (pedido do dono, 07/12/2026).
export const linkView = (link: NavLink, perms: string[]): { label: string; icon: IconName } =>
  link.area === "radar" && !hasAny(perms, "radar") ? { label: "Contatos", icon: "contatos" } : { label: link.label, icon: link.icon };
export const linkTarget = (link: NavLink, perms: string[]) => (link.area ? areaSections(link.area).find((s) => hasAny(perms, s.perm))?.href ?? link.href : link.href);

// Telas internas e palavras que também levam a cada menu na busca.
const PAGES: { href: string; label: string; parent: string; words?: string; perm?: string }[] = [
  { href: "", label: "Dashboard", parent: "Dashboard", words: "inicio visao geral painel de atendimento resumo numeros tempo de resposta espera atendente setor departamento ia equipe mapa de calor horario madrugada respondidas anuncios nps" },
  { href: "/equipe", label: "Chat da equipe", parent: "Chat da equipe", words: "dentro de conversas chat interno equipe colaboradores funcionarios grupo setor departamento recado mensagem interna" },
  { href: "/conversas", label: "Conversas", parent: "Conversas", words: "whatsapp instagram mensagens atendimento caixa de entrada transferir humano" },
  { href: "/radar", label: "Visão geral do Radar", parent: "Radar", perm: "radar", words: "com quem falar crm listas aniversariantes sumiram faltaram detratores promotores mais frequentes leads quentes filtro cerebro" },
  { href: "/radar?aba=funil", label: "Funil (Kanban)", parent: "Radar", perm: "radar", words: "funil pipeline etapas novos qualificados agendados" },
  { href: "/radar?aba=fila", label: "Lembretes da equipe", parent: "Radar", perm: "radar", words: "tarefas lembretes ligar chamar cliente fila de mensagens" },
  { href: "/agenda", label: "Agenda", parent: "Agenda", perm: "agenda", words: "horarios agendamentos marcar remarcar desmarcar confirmar faltas profissionais calendario semana mes grade quem esta livre" },
  { href: "/contatos", label: "Contatos", parent: "Radar", perm: "clientes", words: "clientes leads pacientes alunos memoria perfil" },
  { href: "/contatos/etiquetas", label: "Etiquetas", parent: "Radar", perm: "clientes", words: "tag marcar segmentar segmentacao grupo filtro renomear juntar apagar organizar vip interessado" },
  { href: "/campanhas/criador", label: "Campanhas", parent: "Marketing Digital", words: "campanha disparo envio em massa mensagem lista público etiqueta agendar envio" },
  { href: "/campanhas/fila", label: "Fila de envios", parent: "Marketing Digital", words: "fila de mensagens mensagens da ia enviadas na fila não enviadas falhou cancelar envio" },
  { href: "/campanhas/indicacoes", label: "Indicações", parent: "Marketing Digital", words: "indique e ganhe link de afiliado indicador recompensa presente convite amigo" },
  { href: "/campanhas/artes", label: "Criador de artes", parent: "Marketing Digital", words: "arte post stories feed imagem canva design foto" },
  { href: "/campanhas/legendas", label: "Textos e copys", parent: "Marketing Digital", words: "texto legenda copy instagram whatsapp status hashtag escrever com ia" },
  { href: "/campanhas/modelos", label: "Modelos do WhatsApp", parent: "Marketing Digital", words: "modelos de mensagem templates textos prontos meta whatsapp aprovado utilidade" },
  { href: "/nps", label: "Visão geral", parent: "Satisfação", words: "nps nota avaliacao google promotores detratores responder zona" },
  { href: "/nps/pesquisas", label: "Pesquisas", parent: "Satisfação", words: "pesquisa personalizada criar nova rascunho ativa encerrada arquivada compartilhar qr code link publico" },
  { href: "/nps/respostas", label: "Respostas", parent: "Satisfação", words: "resposta comentario detrator anonima identificada sem retorno" },
  { href: "/questionarios", label: "Questionários", parent: "Questionários", words: "formulario ficha anamnese par-q parq saude termo cadastral aceite declaracao pendencia obrigatorio versao respostas" },
  { href: "/cerebro", label: "Visão geral do Cérebro", parent: "Cérebro da IA", words: "base de conhecimento maturidade o que a naya sabe" },
  { href: "/cerebro/aprendizado", label: "Aprendizado", parent: "Cérebro da IA", words: "ensine a naya sugestoes aprender aprovar descartar conhecimento detectado respostas da equipe" },
  { href: "/cerebro/perguntas", label: "Perguntas e respostas", parent: "Cérebro da IA", words: "faq perguntas frequentes respostas aprovadas ensinar" },
  { href: "/cerebro/documentos", label: "Documentos (somente leitura)", parent: "Cérebro da IA", words: "pdf arquivo cardapio tabela politica regulamento antigos" },
  { href: "/cerebro/entrevista", label: "Treinar a Naya: entrevista", parent: "Cérebro da IA", words: "treinar ensinar conversa perguntas sobre o negocio preencher" },
  { href: "/cerebro/questionario", label: "Treinar a Naya: dados do negócio", parent: "Cérebro da IA", words: "treinar dados do negocio questionario guiado etapas identidade voz operacao politicas limites" },
  { href: "/cerebro/prova", label: "Testar a Naya", parent: "Cérebro da IA", words: "prova teste simular avaliar ia perguntas fixas" },
  { href: "/relatorios", label: "Gerar relatórios e histórico", parent: "Relatórios", words: "apresentacao slides powerpoint canva pdf reuniao dono historico planilha excel" },
  { href: "/conectores", label: "Naya via MCP", parent: "Naya via MCP", words: "integracao integrar mcp claude chatgpt gemini conector conectar assistente celular endereco", perm: "conectores" },
  { href: "/maquinas?filtro=email", label: "Máquinas de e-mail", parent: "Máquinas", words: "email e-mail marketing newsletter promocao publico filtros descadastro unsubscribe nao vem ha dias aniversario recorrente agendar envio", perm: "automacoes" },
  { href: "/campanhas/email-marketing", label: "E-mail Marketing: remetente e templates", parent: "Marketing Digital", words: "email e-mail remetente from reply-to resend template modelo de e-mail assunto botao prévia previa" },
  { href: "/maquinas", label: "Máquinas", parent: "Máquinas", words: "automacao automacoes lembrete confirmacao encerramento nps pesquisa satisfacao falta deteccao mensagem automatica ligar desligar ativar desativar", perm: "automacoes" },
  { href: "/primeiros-passos", label: "Primeiros passos", parent: "Primeiros passos", words: "configurar comecar checklist onboarding", perm: "configuracoes" },
  { href: "/configuracoes", label: "Empresa", parent: "Configurações", words: "nome cidade fuso cnpj cep endereco telefone email inauguracao previsao do tempo clima" },
  { href: "/configuracoes/cadastros", label: "Serviços e profissionais", parent: "Configurações", words: "catalogo precos promocao duracao equipe profissionais" },
  { href: "/configuracoes/conversas", label: "Respostas rápidas e motivos", parent: "Configurações", words: "respostas rapidas atalho barra texto pronto motivo de encerramento finalizacao etiqueta menu com numeros numerado opcoes" },
  { href: "/configuracoes/atendimento", label: "Atendimento e agenda", parent: "Configurações", words: "horario de funcionamento agendamento online link da agenda antecedencia cancelamento horario silencioso avaliacao google" },
  { href: "/configuracoes/resumo", label: "Resumo diário", parent: "Configurações", words: "email e-mail 8h relatorio diario avisos notificacoes" },
  { href: "/configuracoes/canais", label: "Canais", parent: "Configurações", words: "whatsapp instagram site conectar" },
  { href: "/configuracoes/marca", label: "Kit da marca", parent: "Configurações", words: "logo cores fontes fotos identidade visual artes" },
  { href: "/configuracoes/ia", label: "Inteligência artificial", parent: "Configurações", words: "claude chatgpt gemini chave custo teto gasto modo sugestao" },
  { href: "/configuracoes/usuarios", label: "Usuários e permissões", parent: "Configurações", words: "acesso equipe convite perfil permissao senha login usuario" },
];
export { childIsActive, hasAny };
const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Busca dos menus: filtra as telas pelo nome e por palavras parecidas; Enter abre a primeira.
function MenuSearch({ base, perms }: { base: string; perms: string[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const permOf = (parent: string) => LINKS.find((l) => l.label === parent)?.perm;
  const terms = norm(query).split(/\s+/).filter(Boolean);
  const results = terms.length
    ? [
        ...PAGES.filter((p) => { const perm = p.perm ?? permOf(p.parent); return !perm || perms.includes("*") || (Array.isArray(perm) ? perm.some((x) => perms.includes(x)) : perms.includes(perm)); }),
        { href: "/conta/senha", label: "Minha senha", parent: "Minha senha", words: "trocar senha login conta" },
        { href: "/conta", label: "Minha conta e foto", parent: "Minha conta", words: "perfil nome foto avatar" },
      ]
        .map((p) => {
          const title = norm(`${p.parent} ${p.label}`);
          const all = `${title} ${norm(p.words ?? "")}`;
          return { p, ok: terms.every((t) => all.includes(t)), score: terms.filter((t) => title.includes(t)).length };
        })
        .filter((r) => r.ok)
        .sort((a, b) => b.score - a.score)
        .map((r) => r.p)
        .map((p) => (p.parent === "Radar" && !hasAny(perms, "radar") ? { ...p, parent: "Contatos" } : p)) // sem o Radar, Contatos e Etiquetas aparecem sob "Contatos", como no menu
        .slice(0, 8)
    : [];

  const go = (href: string) => {
    setQuery("");
    input.current?.blur();
    router.push(href.startsWith("/conta") ? href : base + href);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((i) => Math.min(i + 1, results.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setSel((i) => Math.max(i - 1, 0)); }
    if (e.key === "Enter" && results[sel]) { e.preventDefault(); go(results[sel].href); }
    if (e.key === "Escape") { setQuery(""); input.current?.blur(); }
  };

  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-2 rounded-lg border border-side-line bg-side-hover px-2.5 py-2 text-side-muted focus-within:border-side-icon focus-within:text-side-ink">
        <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
          <circle cx="9" cy="9" r="5.5" /><path d="m13.2 13.2 3.8 3.8" />
        </svg>
        <input
          ref={input}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setSel(0); }}
          onKeyDown={onKeyDown}
          placeholder="Buscar"
          aria-label="Buscar nos menus"
          className="min-w-0 flex-1 bg-transparent text-sm text-side-ink outline-none placeholder:text-side-muted"
        />
      </label>
      {terms.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-sm" role="listbox" aria-label="Resultados da busca">
          {results.map((r, i) => (
            <li key={r.href} role="option" aria-selected={i === sel}>
              <button
                type="button"
                onMouseEnter={() => setSel(i)}
                onClick={() => go(r.href)}
                className={`flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left ${i === sel ? "bg-side-active text-side-ink" : "text-side-text hover:bg-side-hover hover:text-side-ink"}`}
              >
                <span>{r.label}</span>
                {r.parent !== r.label && <span className="text-[11px] text-side-muted">{r.parent}</span>}
              </button>
            </li>
          ))}
          {results.length === 0 && <li className="px-2.5 py-1.5 text-side-muted">Nada encontrado.</li>}
        </ul>
      )}
    </div>
  );
}

// Cada item aparece se o perfil da pessoa libera. "*" = dono ou equipe Naya.
// "collapsed" (só faz sentido no computador) troca o nome pelo ícone sozinho, com o nome na dica ao passar o mouse.
export function ClientNav({ slug, perms, badges = {}, collapsed = false }: { slug: string; perms: string[]; badges?: Record<string, number>; collapsed?: boolean }) {
  const pathname = usePathname();
  const base = `/c/${slug}`;

  return (
    <div className="flex flex-col gap-3">
      {!collapsed && <MenuSearch base={base} perms={perms} />}
      <div className={`flex flex-col gap-0.5 text-sm ${collapsed ? "w-full items-center" : ""}`}>
        {LINKS.filter((link) => !(link.unless && (perms.includes("*") || perms.includes(link.unless)))).filter((link) => hasAny(perms, link.perm)).map((link) => {
          const href = base + linkTarget(link, perms);
          const view = linkView(link, perms);
          const active = link.href === "" ? pathname === base : [link.href, ...(link.match ?? [])].some((h) => pathname === base + h || pathname.startsWith(`${base}${h}/`));
          const badge = badges[link.href];
          return (
            <Link
              key={link.label}
              href={href}
              title={collapsed ? view.label : undefined}
              aria-current={active ? "page" : undefined}
              className={`relative flex items-center rounded-lg py-2 ${collapsed ? "size-10 justify-center" : "justify-between px-2.5"} ${active ? "bg-side-active font-semibold text-side-ink" : "text-side-text hover:bg-side-hover hover:text-side-ink"}`}
            >
              <span className={`flex min-w-0 items-center ${collapsed ? "" : "gap-2.5"}`}><span className="text-side-icon"><NavIcon name={view.icon} /></span>{!collapsed && (link.hint ? <span className="flex min-w-0 flex-col leading-tight"><span>{view.label}</span><span className="text-[11px] font-normal text-side-muted">{link.hint}</span></span> : view.label)}</span>
              {badge ? (
                collapsed
                  ? <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-icon px-1 text-[10px] font-semibold text-white">{badge}</span>
                  : <span className="rounded-full bg-icon px-1.5 text-xs font-semibold text-white">{badge}</span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`transition-transform ${open ? "" : "rotate-180"}`}>
      <path d="M12.5 4.5 6.5 10l6 5.5" />
    </svg>
  );
}

// Menu do computador: a coluna escura inteira (logo, empresa, primeiros passos e os links do ClientNav).
// Recolhe para só ícones (como o rail do Octadesk) ao clicar na seta; lembra a escolha entre visitas.
type Profile = { name: string; hasName: boolean; role: string; avatar: string | null; links: ProfileLinks; viewAs?: ViewAsOptions | null };

export function DesktopSidebar({ slug, perms, badges, logo, clientBox, onboarding, profile }: {
  slug: string; perms: string[]; badges?: Record<string, number>; logo: ReactNode; clientBox: ReactNode; onboarding: ReactNode; profile: Profile;
}) {
  const [collapsed, setCollapsed] = useState(false);
  // Só lê a preferência salva no primeiro carregamento (o servidor não tem acesso ao localStorage).
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (localStorage.getItem(NAV_KEY) === "1") setCollapsed(true); }, []);
  const toggle = () => setCollapsed((c) => { localStorage.setItem(NAV_KEY, c ? "0" : "1"); return !c; });

  return (
    <nav className={`hidden shrink-0 flex-col side-scope border-r border-side-line bg-side py-6 text-side-text transition-[width] lg:sticky lg:top-0 lg:flex lg:h-screen ${collapsed ? "w-[72px] items-center px-3" : "w-60 px-3"}`}>
      <div className={`flex items-center ${collapsed ? "flex-col gap-2" : "justify-between px-1.5"}`}>
        {!collapsed && logo}
        <button type="button" onClick={toggle} title={collapsed ? "Expandir menu" : "Recolher menu"} aria-label={collapsed ? "Expandir menu" : "Recolher menu"}
          className="flex size-8 shrink-0 items-center justify-center rounded-lg text-side-muted hover:bg-side-hover hover:text-side-ink">
          <ChevronIcon open={!collapsed} />
        </button>
      </div>
      <div className={`mt-4 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto ${collapsed ? "w-full items-center" : ""}`}>
        {!collapsed && clientBox}
        {!collapsed && onboarding}
        <ClientNav slug={slug} perms={perms} badges={badges} collapsed={collapsed} />
      </div>
      {/* Perfil no canto de baixo, em vez do topo da tela. */}
      <div className={`mt-3 w-full border-t border-side-line pt-3 ${collapsed ? "flex justify-center" : ""}`}>
        <ProfileMenu {...profile} openUp collapsed={collapsed} />
      </div>
    </nav>
  );
}

// No celular o menu fica recolhido numa barra no topo e fecha sozinho ao trocar de página.
export function MobileMenu({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <details key={pathname} className="group lg:hidden">
      <summary aria-label="Abrir o menu" className="flex shrink-0 cursor-pointer list-none items-center gap-2 rounded-lg border border-side-line px-2.5 py-2 text-sm text-side-text [&::-webkit-details-marker]:hidden">
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
          <path d="M3 6h14M3 10h14M3 14h14" />
        </svg>
        <span className="hidden sm:inline">Menu</span>
      </summary>
      <div className="absolute inset-x-0 top-full z-20 max-h-[80vh] overflow-y-auto border-t border-side-line bg-side px-4 py-4 shadow-xl">
        {children}
      </div>
    </details>
  );
}
