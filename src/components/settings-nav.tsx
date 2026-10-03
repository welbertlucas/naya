"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Navegação das Configurações em grupos (no computador, uma coluna ao lado; no celular, uma faixa rolável com as mesmas seções).
// "" é a página inicial (Empresa).
export type SettingsGroup = { title: string; items: { href: string; label: string }[] };

export function SettingsNav({ base, groups }: { base: string; groups: SettingsGroup[] }) {
  const pathname = usePathname();
  const isActive = (href: string) => (href ? pathname.startsWith(base + href) : pathname === base);
  return (
    <nav aria-label="Seções das configurações" className="flex gap-1 overflow-x-auto border-b border-line lg:sticky lg:top-20 lg:w-56 lg:shrink-0 lg:flex-col lg:gap-5 lg:self-start lg:overflow-visible lg:border-b-0">
      {groups.map((g) => (
        <div key={g.title} className="flex gap-1 lg:flex-col">
          <p className="hidden px-3 pb-1 text-xs font-medium uppercase tracking-wide text-muted lg:block">{g.title}</p>
          {g.items.map((it) => {
            const active = isActive(it.href);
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
