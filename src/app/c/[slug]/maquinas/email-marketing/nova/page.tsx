import { EmailMachineForm } from "@/components/email-machine-form";
import { Card, NoAccess, Notice, PageHeader } from "@/components/ui";
import { tagsInUse } from "@/lib/campaigns";
import { EMAIL_MACHINE_MODELS } from "@/lib/email-marketing-rules";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { isModuleOff } from "@/lib/module-access-data";
import { conditionsNeedAgenda } from "@/lib/radar";

export default async function NewEmailMachine({ params, searchParams }: PageProps<"/c/[slug]/maquinas/email-marketing/nova">) {
  const { slug } = await params;
  const { aviso, modelo } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" />;
  const agendaOff = await isModuleOff(client.id, "agenda", "ui:maquinas");
  const model = EMAIL_MACHINE_MODELS.find((m) => m.key === modelo && !(agendaOff && conditionsNeedAgenda(m.filters))); // M7: "Quem sumiu" não abre sem a Agenda
  const supabase = await createClient();
  const [{ data: templates }, tags] = await Promise.all([
    supabase.from("email_templates").select("id, name, active, is_default").eq("client_id", client.id).is("archived_at", null).order("is_default", { ascending: false }).order("name"),
    tagsInUse(client.id),
  ]);
  const first = (templates ?? []).find((t) => t.active)?.id ?? "";
  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Máquinas", href: `/c/${slug}/maquinas` }, { label: "Nova máquina", href: `/c/${slug}/maquinas#criar` }, { label: "Para um público" }]} title="Nova máquina para um público" subtitle={model ? `Começando pelo modelo “${model.name}”: ajuste o que quiser. Nasce desligada, você confere o público antes de ligar.` : "Escolha o template, o público por filtros e quando enviar. Nasce desligada: você confere o público antes de ligar."} />
      <Notice message={aviso} />
      <Card><EmailMachineForm slug={slug} agendaOff={agendaOff} templates={templates ?? []} tags={tags} value={{ name: model?.name ?? "", template_id: first, filters: model?.filters ?? {}, schedule: model?.schedule ?? { mode: "agora" }, min_interval_days: model?.min_interval_days ?? null, date: "", time: "09:00" }} /></Card>
    </div>
  );
}
