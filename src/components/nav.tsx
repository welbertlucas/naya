"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

const LINKS = [
  { href: "", label: "Visão geral", perm: null },
  { href: "/conversas", label: "Conversas", perm: "conversas" },
  { href: "/agenda", label: "Agenda", perm: "agenda" },
  { href: "/clientes", label: "Clientes", perm: "clientes" },
  { href: "/cerebro", label: "Cérebro", perm: null },
  { href: "/resumo", label: "E-mail das 8h", perm: null },
];

function Links({ slug, perms, badges, onClick }: { slug: string; perms: string[]; badges: Record<string, number>; onClick?: () => void }) {
  const path = usePathname();
  const base = `/c/${slug}`;
  const can = (p: string | null) => !p || perms.includes("*") || perms.includes(p);
  return (
    <ul className="flex flex-col gap-1">
      {LINKS.filter((l) => can(l.perm)).map((l) => {
        const href = base + l.href;
        const active = l.href === "" ? path === base : path.startsWith(href);
        const badge = badges[l.href];
        return (
          <li key={l.href}>
            <Link href={href} onClick={onClick}
              className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm ${active ? "bg-side-hover font-medium text-white" : "text-side-text hover:bg-side-hover hover:text-white"}`}>
              {l.label}
              {badge ? <span className="rounded-full bg-accent px-2 text-xs font-semibold text-white">{badge}</span> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function SideNav(props: { slug: string; perms: string[]; badges: Record<string, number> }) {
  return <Links {...props} />;
}

export function MobileNav(props: { slug: string; perms: string[]; badges: Record<string, number> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="rounded-lg border border-side-hover px-3 py-1.5 text-sm text-white">
        {open ? "Fechar" : "Menu"}
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-40 border-t border-side-hover bg-side px-4 py-3 shadow-lg">
          <Links {...props} onClick={() => setOpen(false)} />
        </div>
      )}
    </>
  );
}
