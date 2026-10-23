import { AreaShell } from "@/components/area-nav";
import { NoAccess } from "@/components/ui";
import { getClientBySlug, myPerms } from "@/lib/data";
import { canReadContacts } from "@/lib/read-access";

// Contatos, ficha, mesclar e Etiquetas são seções do Radar: mesma coluna de seções.
// F57 (fase 1): só abre quem usa o contato em algum fluxo (clientes, conversas, agenda, radar ou campanhas). Perfil sem nenhuma dessas vê "sem acesso".
export default async function ContactsLayout({ children, params }: LayoutProps<"/c/[slug]/contatos">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!canReadContacts(perms)) return <NoAccess area="Contatos" />;
  return <AreaShell area="radar" slug={slug} perms={perms}>{children}</AreaShell>;
}
