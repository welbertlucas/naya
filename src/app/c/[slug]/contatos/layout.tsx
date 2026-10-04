import { AreaShell } from "@/components/area-nav";
import { getClientBySlug, myPerms } from "@/lib/data";

// Contatos, ficha, mesclar e Etiquetas são seções do Radar: mesma coluna de seções.
export default async function ContactsLayout({ children, params }: LayoutProps<"/c/[slug]/contatos">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  return <AreaShell area="radar" slug={slug} perms={await myPerms(client.id)}>{children}</AreaShell>;
}
