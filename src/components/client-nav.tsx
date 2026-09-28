"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useRef, useState } from "react";

// Menu lateral do Naya (mesmo desenho do Motriz). "perm" pode ser uma lista; "match" = outros caminhos que acendem o item.
const LINKS: { href: string; label: string; perm?: string | string[]; match?: string[] }[] = [
  { href: "", label: "Dashboard", match: ["/atendimento"] },
  { href: "/conversas", label: "Conversas", perm: "conversas" },
  { href: "/equipe", label: "Chat da equipe" },
  { href: "/radar", label: "Radar (CRM)", perm: "radar" },
  { href: "/agenda", label: "Agenda", perm: "agenda" },
  { href: "/contatos", label: "Contatos", perm: "clientes" },
  { href: "/campanhas", label: "Campanhas", perm: "campanhas" },
  { href: "/nps", label: "Satisfação (NPS)", perm: "nps" },
  { href: "/cerebro", label: "Cérebro da IA", perm: "cerebro" },
  { href: "/relatorios", label: "Relatórios", perm: "relatorios" },
  { href: "/conectores", label: "Naya via MCP", perm: "conectores" },
  { href: "/configuracoes", label: "Configurações", perm: "configuracoes" },
];

// Telas internas e palavras que também levam a cada menu na busca.
const PAGES: { href: string; label: string; parent: string; words?: string; perm?: string }[] = [
  { href: "", label: "Dashboard", parent: "Dashboard", words: "inicio visao geral painel de atendimento resumo numeros tempo de resposta espera atendente setor departamento ia equipe mapa de calor horario madrugada respondidas anuncios nps" },
  { href: "/equipe", label: "Chat da equipe", parent: "Chat da equipe", words: "chat interno equipe colaboradores funcionarios grupo setor departamento recado mensagem interna" },
  { href: "/conversas", label: "Conversas", parent: "Conversas", words: "whatsapp instagram telegram site chat mensagens atendimento caixa de entrada transferir humano" },
  { href: "/radar", label: "Com quem falar", parent: "Radar (CRM)", words: "crm listas aniversariantes sumiram faltaram detratores promotores mais frequentes leads quentes filtro" },
  { href: "/radar?aba=funil", label: "Pipeline", parent: "Radar (CRM)", words: "funil etapas novos qualificados agendados" },
  { href: "/radar?aba=fila", label: "Fila de mensagens", parent: "Radar (CRM)", words: "tarefas lembretes enviar" },
  { href: "/radar?aba=modelos", label: "Modelos de mensagem", parent: "Radar (CRM)", words: "templates textos prontos meta whatsapp aprovado" },
  { href: "/agenda", label: "Agenda", parent: "Agenda", words: "horarios agendamentos marcar remarcar desmarcar confirmar faltas profissionais calendario semana mes grade quem esta livre" },
  { href: "/contatos", label: "Contatos", parent: "Contatos", words: "clientes leads pacientes alunos memoria perfil" },
  { href: "/campanhas/criador", label: "Criador de campanhas", parent: "Campanhas", words: "campanha disparo envio em massa mensagem lista público etiqueta agendar envio" },
  { href: "/campanhas/indicacoes", label: "Indicações", parent: "Campanhas", words: "indique e ganhe link de afiliado indicador recompensa presente convite amigo" },
  { href: "/campanhas/artes", label: "Criador de artes", parent: "Campanhas", words: "arte post stories feed imagem canva design foto" },
  { href: "/campanhas/legendas", label: "Legendas e copys", parent: "Campanhas", words: "texto legenda copy instagram whatsapp status hashtag" },
  { href: "/nps", label: "Satisfação (NPS)", parent: "Satisfação (NPS)", words: "pesquisa nota avaliacao google promotores detratores responder" },
  { href: "/cerebro", label: "Cérebro da IA", parent: "Cérebro da IA", words: "base de conhecimento questionario faq perguntas ensinar maturidade" },
  { href: "/relatorios", label: "Gerar relatórios e histórico", parent: "Relatórios", words: "apresentacao slides powerpoint canva pdf reuniao dono historico planilha excel" },
  { href: "/conectores", label: "Naya via MCP", parent: "Naya via MCP", words: "mcp claude chatgpt gemini conector conectar assistente celular endereco", perm: "conectores" },
  { href: "/primeiros-passos", label: "Primeiros passos", parent: "Primeiros passos", words: "configurar comecar checklist onboarding", perm: "configuracoes" },
  { href: "/configuracoes", label: "Empresa", parent: "Configurações", words: "nome cidade segmento fuso cnpj cep endereco telefone email inauguracao previsao do tempo clima" },
  { href: "/configuracoes/cadastros", label: "Serviços e profissionais", parent: "Configurações", words: "catalogo precos promocao duracao equipe profissionais" },
  { href: "/configuracoes/conversas", label: "Respostas rápidas e motivos", parent: "Configurações", words: "respostas rapidas atalho barra texto pronto motivo de encerramento finalizacao etiqueta" },
  { href: "/configuracoes/atendimento", label: "Atendimento e agenda", parent: "Configurações", words: "horario de funcionamento agendamento online link da agenda antecedencia cancelamento horario silencioso avaliacao google" },
  { href: "/configuracoes/resumo", label: "Resumo diário", parent: "Configurações", words: "email e-mail 8h relatorio diario avisos notificacoes" },
  { href: "/configuracoes/canais", label: "Canais", parent: "Configurações", words: "whatsapp instagram telegram site messenger conectar" },
  { href: "/configuracoes/ia", label: "Inteligência artificial", parent: "Configurações", words: "claude chatgpt gemini chave custo teto gasto modo sugestao" },
  { href: "/configuracoes/usuarios", label: "Usuários e permissões", parent: "Configurações", words: "acesso equipe convite perfil permissao senha login usuario" },
];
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
      <label className="flex items-center gap-2 rounded-lg border border-[#33423b] bg-side-hover px-2.5 py-2 text-side-muted focus-within:border-[#a48bff] focus-within:text-white">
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
          className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-side-muted"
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
                className={`flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left ${i === sel ? "bg-side-active text-white" : "hover:bg-side-hover hover:text-white"}`}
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
export function ClientNav({ slug, perms, badges = {} }: { slug: string; perms: string[]; badges?: Record<string, number> }) {
  const pathname = usePathname();
  const base = `/c/${slug}`;

  return (
    <div className="flex flex-col gap-3">
    <MenuSearch base={base} perms={perms} />
    <div className="flex flex-col gap-0.5 text-sm">
      {LINKS.filter((link) => !link.perm || perms.includes("*") || [link.perm].flat().some((x) => perms.includes(x))).map((link) => {
        const href = base + link.href;
        const active = link.href === "" ? pathname === base : [link.href, ...(link.match ?? [])].some((h) => pathname.startsWith(base + h));
        return (
          <Link
            key={link.label}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center justify-between rounded-lg px-2.5 py-2 ${active ? "bg-side-active font-semibold text-white" : "hover:bg-side-hover hover:text-white"}`}
          >
            {link.label}
            {badges[link.href] ? <span className="rounded-full bg-accent px-1.5 text-xs font-semibold text-white">{badges[link.href]}</span> : null}
          </Link>
        );
      })}
    </div>
    </div>
  );
}

// No celular o menu fica recolhido numa barra no topo e fecha sozinho ao trocar de página.
export function MobileMenu({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <details key={pathname} className="group lg:hidden">
      <summary aria-label="Abrir o menu" className="flex shrink-0 cursor-pointer list-none items-center gap-2 rounded-lg border border-[#33423b] px-2.5 py-2 text-sm text-white [&::-webkit-details-marker]:hidden">
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
          <path d="M3 6h14M3 10h14M3 14h14" />
        </svg>
        <span className="hidden sm:inline">Menu</span>
      </summary>
      <div className="absolute inset-x-0 top-full z-20 max-h-[80vh] overflow-y-auto border-t border-[#33423b] bg-side px-4 py-4 shadow-xl">
        {children}
      </div>
    </details>
  );
}
