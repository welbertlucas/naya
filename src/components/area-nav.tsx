"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useRef } from "react";
import { AREAS, areaSections, childIsActive, hasAny, type AreaKey } from "@/lib/nav-areas";

// Faixa de abas das seções de uma área (Radar, Cérebro da IA, Marketing Digital, Satisfação) — o mesmo desenho de Configurações:
// uma linha de abas acima do conteúdo (rola de lado em tela estreita), com um traço separando os grupos. Cada seção só aparece
// para quem tem a permissão dela.
export function AreaNav({ area, slug, perms }: { area: AreaKey; slug: string; perms: string[] }) {
  const pathname = usePathname();
  const aba = useSearchParams().get("aba");
  const base = `/c/${slug}`;
  const all = areaSections(area);
  const groups = AREAS[area].groups.map((g) => ({ ...g, items: g.items.filter((i) => hasAny(perms, i.perm)) })).filter((g) => g.items.length);
  return (
    <nav aria-label={`Seções de ${AREAS[area].label}`} className="flex items-center gap-1 overflow-x-auto overflow-y-hidden border-b border-line [scrollbar-width:none] print:hidden">
      {groups.map((g, gi) => (
        <div key={g.title ?? gi} role="group" aria-label={g.title} className={`flex shrink-0 items-center gap-1 ${gi > 0 ? "ml-2 border-l border-line pl-3" : ""}`}>
          {g.items.map((it) => {
            const active = childIsActive(all, it, pathname, base, aba);
            return <TabLink key={it.href} href={base + it.href} active={active} label={it.label} />;
          })}
        </div>
      ))}
    </nav>
  );
}

// Aba da faixa de seções (usada por Área e por Configurações): sublinhado na seção atual, nada de coluna lateral
// tomando largura do conteúdo.
// Em tela estreita a faixa rola de lado: a aba atual é trazida para a vista (sem rolar a página), para nunca ficar escondida fora da tela.
export function TabLink({ href, active, label }: { href: string; active: boolean; label: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => { if (active) ref.current?.scrollIntoView({ inline: "nearest", block: "nearest" }); }, [active]);
  return (
    <Link ref={ref} href={href} aria-current={active ? "page" : undefined}
      className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition-colors ${active ? "border-accent font-semibold text-accent-ink" : "border-transparent text-muted hover:border-line hover:text-ink"}`}>
      {label}
    </Link>
  );
}

// Moldura da área: coluna de seções + conteúdo (e, se a área tiver, o título dela por cima).
// "fullWidthOn": telas de trabalho que precisam da largura toda (ex.: o editor de uma arte) — ali a coluna não aparece; a tela tem o seu próprio "voltar".
export function AreaShell({ area, slug, perms, header, fullWidthOn, children }: { area: AreaKey; slug: string; perms: string[]; header?: ReactNode; fullWidthOn?: string; children: ReactNode }) {
  const pathname = usePathname();
  const full = !!fullWidthOn && new RegExp(fullWidthOn).test(pathname.replace(`/c/${slug}`, ""));
  return (
    <div className="flex flex-col gap-5">
      {header}
      {!full && <AreaNav area={area} slug={slug} perms={perms} />}
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </div>
  );
}
