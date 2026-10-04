import { AreaShell } from "@/components/area-nav";
import { NoAccess, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

export default async function CampaignsLayout({ children, params }: LayoutProps<"/c/[slug]/campanhas">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "campanhas")) return <NoAccess area="Marketing Digital" />;
  return (
    <AreaShell area="marketing" slug={slug} perms={perms} header={<div className="print:hidden"><PageHeader eyebrow={client.name} title="Marketing Digital" /></div>}>
      {children}
    </AreaShell>
  );
}
