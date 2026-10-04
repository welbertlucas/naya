"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { AREAS, areaSections, childIsActive, hasAny, type AreaKey } from "@/lib/nav-areas";

// Coluna de seções de uma área (Radar, Cérebro da IA, Marketing Digital, Satisfação) — o mesmo desenho de Configurações:
// no computador, uma coluna ao lado do conteúdo (com títulos de grupo); no celular, uma faixa de abas rolável. Cada seção só aparece
// para quem tem a permissão dela.
export function AreaNav({ area, slug, perms }: { area: AreaKey; slug: string; perms: string[] }) {
  const pathname = usePathname();
  const aba = useSearchParams().get("aba");
  const base = `/c/${slug}`;
  const all = areaSections(area);
  const groups = AREAS[area].groups.map((g) => ({ ...g, items: g.items.filter((i) => hasAny(perms, i.perm)) })).filter((g) => g.items.length);
  const titled = groups.length > 1;
  return (
    <nav aria-label={`Seções de ${AREAS[area].label}`} className="flex gap-1 overflow-x-auto border-b border-line print:hidden lg:sticky lg:top-20 lg:w-52 lg:shrink-0 lg:flex-col lg:gap-5 lg:self-start lg:overflow-visible lg:border-b-0">
      {groups.map((g, gi) => (
        <div key={g.title ?? gi} className="flex gap-1 lg:flex-col">
          {titled && g.title && <p className="hidden px-3 pb-1 text-xs font-medium uppercase tracking-wide text-muted lg:block">{g.title}</p>}
          {g.items.map((it) => {
            const active = childIsActive(all, it, pathname, base, aba);
            return (
              <Link key={it.href} href={base + it.href} aria-current={active ? "page" : undefined}
                className={`whitespace-nowrap px-3 py-2 text-sm lg:rounded-lg ${active ? "border-b-2 border-accent font-semibold lg:border-b-0 lg:bg-accent-soft lg:text-accent-ink" : "text-muted hover:text-ink lg:hover:bg-ground"}`}>
                {it.label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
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
      <div className="flex flex-col gap-5 lg:flex-row lg:gap-8">
        {!full && <AreaNav area={area} slug={slug} perms={perms} />}
        <div className="flex min-w-0 flex-1 flex-col gap-5">{children}</div>
      </div>
    </div>
  );
}
