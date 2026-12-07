import { EmailTemplateForm } from "@/components/email-template-form";
import { Card, NoAccess, Notice, PageHeader } from "@/components/ui";
import { getBrand } from "@/lib/brand-kit-data";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { getSender } from "@/lib/email-marketing";
import { emailLogoFor } from "@/lib/email-marketing-rules";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

export default async function NewEmailTemplate({ params, searchParams }: PageProps<"/c/[slug]/campanhas/email-marketing/modelo/novo">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="E-mail Marketing" moduleOff={await permBlockedByModule(client.id, "automacoes", "tela")} />;
  const supabase = await createClient();
  const [brand, sender] = await Promise.all([getBrand(client.id), getSender(supabase, client.id)]);
  const tone = sender?.logo_tone ?? "escuro";
  const { data: references } = await supabase.from("contacts").select("id, name").eq("client_id", client.id).is("merged_into", null).order("created_at", { ascending: false }).limit(30);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader crumbs={[{ label: "E-mail Marketing", href: `/c/${slug}/campanhas/email-marketing` }, { label: "Novo template" }]} title="Novo template" />
      <Notice message={aviso} />
      <Card><EmailTemplateForm slug={slug} references={references ?? []} companyName={client.name} primary={brand.colors.primary} logoUrl={emailLogoFor(brand, tone)} headerTone={tone} value={{ name: "", subject: "", body: "", button_label: "", button_url: "" }} /></Card>
    </div>
  );
}
