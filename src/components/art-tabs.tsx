import Link from "next/link";

// Sub-abas do Criador de artes: as artes criadas e os modelos (da Naya e da empresa).
export function ArtTabs({ slug, active }: { slug: string; active: "artes" | "modelos" }) {
  const base = `/c/${slug}/campanhas/artes`;
  const items = [{ key: "artes", href: base, label: "Artes" }, { key: "modelos", href: `${base}/modelos`, label: "Meus modelos" }] as const;
  return (
    <nav aria-label="Criador de artes" className="flex gap-2">
      {items.map((t) => (
        <Link key={t.key} href={t.href} aria-current={active === t.key ? "page" : undefined}
          className={`rounded-full border px-4 py-1.5 text-sm ${active === t.key ? "border-accent bg-accent-soft font-semibold" : "border-line text-muted hover:border-accent hover:text-ink"}`}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
