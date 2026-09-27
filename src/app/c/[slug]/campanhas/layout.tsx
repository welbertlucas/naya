import { CampaignTabs } from "@/components/campaign-tabs";
import { NoAccess, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

export default async function CampaignsLayout({ children, params }: LayoutProps<"/c/[slug]/campanhas">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "campanhas")) return <NoAccess area="Campanhas" />;
  return (
    <div className="flex flex-col gap-5">
      <div className="print:hidden"><PageHeader eyebrow={client.name} title="Campanhas" /></div>
      <CampaignTabs slug={slug} />
      {children}
    </div>
  );
}
