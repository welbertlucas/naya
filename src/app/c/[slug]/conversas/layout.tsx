import { NoAccess } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

// F57 (fase 3, telas): Conversas só abre para quem tem a permissão "conversas". Antes o item sumia do menu, mas o endereço /conversas mostrava todas as
// conversas e mensagens a qualquer usuário da empresa (só escondia o campo de resposta). Vale também para Mensagens não recebidas.
export default async function ConversationsLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "conversas")) return <NoAccess area="Conversas" />;
  return children;
}
