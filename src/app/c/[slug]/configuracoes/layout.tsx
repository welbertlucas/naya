import { SubTabs } from "@/components/sub-tabs";
import { NoAccess, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

export default async function SettingsLayout({ children, params }: LayoutProps<"/c/[slug]/configuracoes">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "configuracoes")) return <NoAccess area="Configurações" />;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Configurações" />
      <SubTabs
        base={`/c/${slug}/configuracoes`}
        label="Seções das configurações"
        tabs={[
          { href: "", label: "Empresa" },
          { href: "/cadastros", label: "Serviços e profissionais" },
          { href: "/atendimento", label: "Atendimento e agenda" },
          { href: "/conversas", label: "Conversas" },
          { href: "/resumo", label: "Resumo diário" },
          { href: "/canais", label: "Canais" },
          { href: "/ia", label: "Inteligência artificial" },
          { href: "/conectores", label: "Conectores (Claude e ChatGPT)" },
          ...(hasPerm(perms, "equipe") ? [{ href: "/usuarios", label: "Usuários e permissões" }] : []),
        ]}
      />
      {children}
    </div>
  );
}
