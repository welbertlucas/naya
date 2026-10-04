import { AreaShell } from "@/components/area-nav";
import { getClientBySlug, myPerms } from "@/lib/data";

// Satisfação: coluna de seções (Visão geral, Pesquisas, Respostas) ao lado das telas. Cada página continua conferindo a permissão.
export default async function SatisfactionLayout({ children, params }: LayoutProps<"/c/[slug]/nps">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  return <AreaShell area="satisfacao" slug={slug} perms={await myPerms(client.id)}>{children}</AreaShell>;
}
