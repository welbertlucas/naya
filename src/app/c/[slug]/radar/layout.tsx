import { AreaShell } from "@/components/area-nav";
import { getClientBySlug, myPerms } from "@/lib/data";

// Radar (relacionamento/CRM): coluna de seções ao lado das telas do Radar. Contatos e Etiquetas usam a mesma coluna (contatos/layout.tsx).
export default async function RadarLayout({ children, params }: LayoutProps<"/c/[slug]/radar">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  return <AreaShell area="radar" slug={slug} perms={await myPerms(client.id)}>{children}</AreaShell>;
}
