"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Abas de uma área do painel (Configurações, Financeiro). "" é a página inicial da área.
export function SubTabs({ base, tabs, label, hideOnDesktop }: { base: string; tabs: { href: string; label: string; also?: string[] }[]; label: string; hideOnDesktop?: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className={`${hideOnDesktop ? "section-tabs " : ""}flex gap-1 overflow-x-auto border-b border-line`}>
      {tabs.map((t) => {
        const href = base + t.href;
        const active = (t.also ?? []).some((a) => pathname.startsWith(base + a)) || (t.href ? pathname.startsWith(href) : pathname === base);
        return (
          <Link
            key={t.label}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap px-3 py-2 text-sm ${active ? "border-b-2 border-accent font-semibold" : "text-muted hover:text-ink"}`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
