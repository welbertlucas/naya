import { AreaShell } from "@/components/area-nav";
import { PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

// Cérebro da IA: o que a Naya sabe sobre a empresa. Coluna de seções (Visão geral, Aprendizado, Perguntas e respostas, Treinar a Naya);
// Testar a Naya fica dentro de Treinar a Naya e os Documentos antigos ficam só para consulta, fora da coluna.
export default async function BrainLayout({ children, params }: LayoutProps<"/c/[slug]/cerebro">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  const canEdit = hasPerm(perms, "cerebro");
  return (
    <AreaShell area="cerebro" slug={slug} perms={perms} header={<PageHeader eyebrow={client.name} title="Cérebro da IA" />}>
      {!canEdit && <p className="rounded-lg bg-ground px-3 py-2 text-sm text-muted">Você pode consultar e testar o Cérebro. Para editar, o seu perfil precisa da permissão “Cérebro da IA”.</p>}
      {children}
    </AreaShell>
  );
}
