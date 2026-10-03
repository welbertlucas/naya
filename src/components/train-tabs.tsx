import Link from "next/link";

// "Treinar" no Cérebro tem duas formas de ensinar a Naya sobre o negócio: conversando (Entrevista) ou preenchendo (Dados do negócio).
// É a escolha dentro da seção, não uma navegação do menu: por isso aparece também no computador.
export function TrainTabs({ slug, active }: { slug: string; active: "entrevista" | "dados" }) {
  const items = [
    { key: "entrevista" as const, label: "Entrevista", hint: "a Naya pergunta e você responde", href: `/c/${slug}/cerebro/entrevista` },
    { key: "dados" as const, label: "Dados do negócio", hint: "preencher etapa por etapa", href: `/c/${slug}/cerebro/questionario` },
  ];
  return (
    <nav aria-label="Formas de treinar a Naya" className="flex flex-wrap gap-2">
      {items.map((i) => (
        <Link key={i.key} href={i.href} aria-current={active === i.key ? "page" : undefined}
          className={`flex flex-col rounded-xl border px-4 py-2 text-sm ${active === i.key ? "border-accent bg-accent-soft font-semibold" : "border-line bg-surface text-muted hover:border-accent hover:text-ink"}`}>
          {i.label}<span className="text-xs font-normal text-muted">{i.hint}</span>
        </Link>
      ))}
    </nav>
  );
}
