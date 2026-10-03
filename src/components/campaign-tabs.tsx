"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Abas de Campanhas (como o Marketing digital do Motriz).
const TABS = [
  { href: "/campanhas/criador", label: "Campanhas" },
  { href: "/campanhas/email-marketing", label: "E-mail Marketing" },
  { href: "/campanhas/artes", label: "Criador de artes" },
  { href: "/campanhas/legendas", label: "Textos e copys" },
  { href: "/campanhas/indicacoes", label: "Indicações" },
];

export function CampaignTabs({ slug }: { slug: string }) {
  const pathname = usePathname();
  const base = `/c/${slug}`;
  return (
    <nav aria-label="Marketing Digital" className="section-tabs flex gap-1 overflow-x-auto border-b border-line print:hidden">
      {TABS.map((t) => {
        const href = base + t.href;
        const active = pathname.startsWith(href);
        return (
          <Link key={t.href} href={href} aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap px-3 py-2 text-sm ${active ? "border-b-2 border-accent font-semibold" : "text-muted hover:text-ink"}`}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
