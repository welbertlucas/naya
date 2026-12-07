"use client";

import { TabLink } from "@/components/area-nav";
import { usePathname } from "next/navigation";

// Navegação das Configurações em grupos (faixa de abas acima do conteúdo, rolável em tela estreita).
// "" é a página inicial (Empresa).
export type SettingsGroup = { title: string; items: { href: string; label: string }[] };

export function SettingsNav({ base, groups }: { base: string; groups: SettingsGroup[] }) {
  const pathname = usePathname();
  const isActive = (href: string) => (href ? pathname.startsWith(base + href) : pathname === base);
  return (
    <nav aria-label="Seções das configurações" className="flex items-center gap-1 overflow-x-auto overflow-y-hidden border-b border-line [scrollbar-width:none]">
      {groups.map((g, gi) => (
        <div key={g.title} role="group" aria-label={g.title} className={`flex shrink-0 items-center gap-1 ${gi > 0 ? "ml-2 border-l border-line pl-3" : ""}`}>
          {g.items.map((it) => <TabLink key={it.href} href={base + it.href} active={isActive(it.href)} label={it.label} />)}
        </div>
      ))}
    </nav>
  );
}
