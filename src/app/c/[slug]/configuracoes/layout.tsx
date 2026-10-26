import { SettingsNav, type SettingsGroup } from "@/components/settings-nav";
import { NoAccess, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

export default async function SettingsLayout({ children, params }: LayoutProps<"/c/[slug]/configuracoes">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "configuracoes")) return <NoAccess area="Configurações" />;
  // As 9 seções de antes, agrupadas pelo que a pessoa quer fazer. Os endereços não mudam.
  const groups: SettingsGroup[] = [
    { title: "Empresa", items: [
      { href: "", label: "Empresa" },
      { href: "/cadastros", label: "Serviços e profissionais" },
      { href: "/modalidades", label: "Modalidades" },
      { href: "/atendimento", label: "Atendimento e agenda" },
      { href: "/marca", label: "Kit da marca" },
    ] },
    { title: "Atendimento e IA", items: [
      { href: "/conversas", label: "Conversas" },
      { href: "/canais", label: "Canais" },
      { href: "/ia", label: "Inteligência artificial" },
      { href: "/integracoes", label: "Integrações" },
      { href: "/resumo", label: "Resumo diário" },
    ] },
    ...(hasPerm(perms, "equipe") ? [{ title: "Acesso", items: [{ href: "/usuarios", label: "Usuários e permissões" }] }] : []),
  ];
  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Configurações" />
      <div className="flex flex-col gap-5">
        <SettingsNav base={`/c/${slug}/configuracoes`} groups={groups} />
        <div className="flex min-w-0 flex-1 flex-col gap-5">{children}</div>
      </div>
    </div>
  );
}
