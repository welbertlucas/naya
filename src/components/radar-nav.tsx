import Link from "next/link";
import { hasPerm } from "@/lib/data";

// Seções do Radar (relacionamento/CRM): as telas do Radar e também Contatos e Etiquetas. Cada seção só aparece para quem tem a
// permissão dela (Radar: "radar"; Contatos e Etiquetas: "clientes"). As mesmas seções estão no submenu do menu lateral.
export type RadarSection = "listas" | "funil" | "fila" | "modelos" | "contatos" | "etiquetas";
const SECTIONS: { key: RadarSection; label: string; href: string; perm: string }[] = [
  { key: "listas", label: "Visão geral", href: "/radar?aba=listas", perm: "radar" },
  { key: "contatos", label: "Contatos", href: "/contatos", perm: "clientes" },
  { key: "etiquetas", label: "Etiquetas", href: "/contatos/etiquetas", perm: "clientes" },
  { key: "funil", label: "Funil", href: "/radar?aba=funil", perm: "radar" },
  { key: "fila", label: "Fila de mensagens", href: "/radar?aba=fila", perm: "radar" },
  { key: "modelos", label: "Modelos de mensagem", href: "/radar?aba=modelos", perm: "radar" },
];

export function RadarNav({ slug, perms, active }: { slug: string; perms: string[]; active: RadarSection }) {
  return (
    <nav aria-label="Seções do Radar" className="section-tabs flex gap-1 overflow-x-auto border-b border-line">
      {SECTIONS.filter((s) => hasPerm(perms, s.perm)).map((s) => (
        <Link key={s.key} href={`/c/${slug}${s.href}`} aria-current={active === s.key ? "page" : undefined}
          className={`whitespace-nowrap px-3 py-2 text-sm ${active === s.key ? "border-b-2 border-accent font-semibold" : "text-muted hover:text-ink"}`}>
          {s.label}
        </Link>
      ))}
    </nav>
  );
}
