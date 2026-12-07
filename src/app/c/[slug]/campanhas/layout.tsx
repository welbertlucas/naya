import { AreaShell } from "@/components/area-nav";
import { NoAccess, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { ART_EDITOR_FULL_WIDTH } from "@/lib/nav-areas";
import { permBlockedByModule } from "@/lib/module-access-data";

export default async function CampaignsLayout({ children, params }: LayoutProps<"/c/[slug]/campanhas">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "campanhas")) return <NoAccess area="Marketing Digital" moduleOff={await permBlockedByModule(client.id, "campanhas", "tela")} />;
  return (
    <AreaShell area="marketing" slug={slug} perms={perms} fullWidthOn={ART_EDITOR_FULL_WIDTH} header={<div className="print:hidden"><PageHeader eyebrow={client.name} title="Marketing Digital" /></div>}>
      {children}
    </AreaShell>
  );
}
