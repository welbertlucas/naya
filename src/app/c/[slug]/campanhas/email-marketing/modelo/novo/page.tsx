import { EmailTemplateForm } from "@/components/email-template-form";
import { Card, NoAccess, Notice, PageHeader } from "@/components/ui";
import { getBrand } from "@/lib/brand-kit-data";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

export default async function NewEmailTemplate({ params, searchParams }: PageProps<"/c/[slug]/campanhas/email-marketing/modelo/novo">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="E-mail Marketing" />;
  const brand = await getBrand(client.id);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader crumbs={[{ label: "E-mail Marketing", href: `/c/${slug}/campanhas/email-marketing` }, { label: "Novo template" }]} title="Novo template" />
      <Notice message={aviso} />
      <Card><EmailTemplateForm slug={slug} companyName={client.name} primary={brand.colors.primary} logoUrl={brand.logoUrl} value={{ name: "", subject: "", body: "", button_label: "", button_url: "" }} /></Card>
    </div>
  );
}
