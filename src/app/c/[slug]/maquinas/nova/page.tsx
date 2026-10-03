import Link from "next/link";
import { NoAccess, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

// Nova máquina: primeiro o tipo. Cada tipo tem o seu formulário, mas as duas vivem no mesmo módulo de Máquinas.
export default async function NovaMaquinaPage({ params }: PageProps<"/c/[slug]/maquinas/nova">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" />;
  const base = `/c/${slug}/maquinas`;
  const options = [
    { href: `${base}/nova/evento`, title: "Por evento", text: "Algo acontece e a sequência de mensagens é disparada.", hint: "Ex.: o cliente compareceu, faltou ou cancelou; a conversa foi encerrada." },
    { href: `${base}/email-marketing/nova`, title: "Para um público", text: "Comunicação direcionada para um público selecionado.", hint: "Ex.: quem não vem há 60 dias, aniversariantes, clientes novos." },
  ];
  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Máquinas", href: base }, { label: "Nova máquina" }]} title="Nova máquina" subtitle="Que tipo de máquina você quer criar?" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {options.map((o) => (
          <Link key={o.href} href={o.href} className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-6 shadow-sm hover:border-accent">
            <span className="font-display text-xl font-bold">{o.title}</span>
            <span className="text-sm">{o.text}</span>
            <span className="text-xs text-muted">{o.hint}</span>
            <span className="mt-2 text-sm font-medium text-accent">Escolher →</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
