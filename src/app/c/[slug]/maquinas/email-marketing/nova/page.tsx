import { EmailMachineForm } from "@/components/email-machine-form";
import { Card, NoAccess, Notice, PageHeader } from "@/components/ui";
import { tagsInUse } from "@/lib/campaigns";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export default async function NewEmailMachine({ params, searchParams }: PageProps<"/c/[slug]/maquinas/email-marketing/nova">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" />;
  const supabase = await createClient();
  const [{ data: templates }, tags] = await Promise.all([
    supabase.from("email_templates").select("id, name, active, is_default").eq("client_id", client.id).is("archived_at", null).order("is_default", { ascending: false }).order("name"),
    tagsInUse(client.id),
  ]);
  const first = (templates ?? []).find((t) => t.active)?.id ?? "";
  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Máquinas", href: `/c/${slug}/maquinas` }, { label: "E-mail Marketing", href: `/c/${slug}/maquinas/email-marketing` }, { label: "Nova" }]} title="Nova máquina de e-mail" subtitle="Nasce desligada: você confere o público antes de ligar." />
      <Notice message={aviso} />
      <Card><EmailMachineForm slug={slug} templates={templates ?? []} tags={tags} value={{ name: "", template_id: first, filters: {}, schedule: { mode: "agora" }, min_interval_days: null, date: "", time: "09:00" }} /></Card>
    </div>
  );
}
