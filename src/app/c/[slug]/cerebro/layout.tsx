import { SubTabs } from "@/components/sub-tabs";
import { PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

// Cérebro da IA: o que a Naya sabe sobre a empresa.
export default async function BrainLayout({ children, params }: LayoutProps<"/c/[slug]/cerebro">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const canEdit = hasPerm(await myPerms(client.id), "cerebro");
  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Cérebro da IA" />
      <SubTabs
        base={`/c/${slug}/cerebro`}
        label="Seções do Cérebro"
        tabs={[
          { href: "", label: "Visão geral" },
          { href: "/entrevista", label: "Entrevista" },
          { href: "/questionario", label: "Questionário" },
          { href: "/documentos", label: "Documentos" },
          { href: "/perguntas", label: "Perguntas e respostas" },
          { href: "/prova", label: "Prova" },
        ]}
      />
      {!canEdit && <p className="rounded-lg bg-ground px-3 py-2 text-sm text-muted">Você pode consultar e testar o Cérebro. Para editar, o seu perfil precisa da permissão “Cérebro da IA”.</p>}
      {children}
    </div>
  );
}
