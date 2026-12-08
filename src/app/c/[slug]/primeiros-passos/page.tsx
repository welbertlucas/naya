import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { getOnboarding } from "@/lib/onboarding";

// Primeiros passos: a lista do que configurar, com o progresso.
export default async function OnboardingPage({ params }: PageProps<"/c/[slug]/primeiros-passos">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const [o, perms] = await Promise.all([getOnboarding(client), myPerms(client.id)]);
  const manager = hasPerm(perms, "configuracoes");
  const next = o.steps.find((s) => !s.done && !s.soon);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Primeiros passos" />
      <section className="flex flex-wrap items-center gap-5 rounded-xl border border-line bg-surface p-5">
        <div className="relative grid size-20 place-items-center">
          <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90"><circle cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="3" /><circle cx="18" cy="18" r="15.5" fill="none" stroke="#6B46E5" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${(o.done / o.total) * 97.4} 97.4`} /></svg>
          <b className="font-display text-xl">{o.done}/{o.total}</b>
        </div>
        <div className="flex flex-col gap-1">
          <b className="text-lg">{o.done >= o.total ? "Tudo configurado! 🎉" : o.total - o.done === 1 ? "Falta 1 passo para a Naya trabalhar por completo" : `Faltam ${o.total - o.done} passos para a Naya trabalhar por completo`}</b>
          {next && <span className="text-sm text-muted">Próximo: <Link href={next.href} className="text-accent hover:underline">{next.title}</Link></span>}
          {!manager && <span className="text-xs text-muted">Alguns passos só o dono do negócio consegue fazer.</span>}
        </div>
      </section>
      <ol className="flex flex-col gap-2">
        {o.steps.map((s, i) => (
          <li key={s.key} className={`flex flex-wrap items-center gap-4 rounded-xl border p-4 ${s.done ? "border-ok/30 bg-ok-soft/40" : s.soon ? "border-dashed border-line bg-surface opacity-70" : "border-line bg-surface"}`}>
            <span className={`grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold ${s.done ? "bg-ok text-white" : "bg-ground text-muted"}`}>{s.done ? "✓" : i + 1}</span>
            <span className="min-w-[12rem] flex-1"><b className="block">{s.title}</b><span className="text-sm text-muted">{s.text}</span></span>
            {s.soon ? <span className="rounded-full bg-ground px-3 py-1 text-xs text-muted">em breve</span>
              : s.done ? <Link href={s.href} className="text-sm text-muted hover:underline">Ver</Link>
              : <Link href={s.href} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink">Fazer agora</Link>}
          </li>
        ))}
      </ol>
    </div>
  );
}
