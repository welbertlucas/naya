import { EmailMachineForm } from "@/components/email-machine-form";
import { Card, NoAccess, Notice, PageHeader } from "@/components/ui";
import { tagsInUse } from "@/lib/campaigns";
import { EMAIL_MACHINE_MODELS } from "@/lib/email-marketing-rules";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { isModuleOff, permBlockedByModule } from "@/lib/module-access-data";
import { conditionsNeedAgenda, describeConditions, smartListsFor } from "@/lib/radar";

export default async function NewEmailMachine({ params, searchParams }: PageProps<"/c/[slug]/maquinas/email-marketing/nova">) {
  const { slug } = await params;
  const { aviso, modelo } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" moduleOff={await permBlockedByModule(client.id, "automacoes", "tela")} />;
  const agendaOff = await isModuleOff(client.id, "agenda", "ui:maquinas");
  const model = EMAIL_MACHINE_MODELS.find((m) => m.key === modelo && !(agendaOff && conditionsNeedAgenda(m.filters))); // M7: "Quem sumiu" não abre sem a Agenda
  const supabase = await createClient();
  const [{ data: templates }, tags, { data: savedFilters }] = await Promise.all([
    supabase.from("email_templates").select("id, name, active, is_default").eq("client_id", client.id).is("archived_at", null).order("is_default", { ascending: false }).order("name"),
    tagsInUse(client.id),
    supabase.from("crm_filters").select("id, name").eq("client_id", client.id).order("name"),
  ]);
  const first = (templates ?? []).find((t) => t.active)?.id ?? "";
  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Máquinas", href: `/c/${slug}/maquinas` }, { label: "Nova máquina", href: `/c/${slug}/maquinas#criar` }, { label: "Para um público" }]} title="Nova máquina para um público" subtitle={model ? `Começando pelo modelo “${model.name}”: ajuste o que quiser. Nasce desligada, você confere o público antes de ligar.` : "Escolha o template, o público do Radar e quando enviar. Nasce desligada: você confere o público antes de ligar."} />
      <Notice message={aviso} />
      <Card><EmailMachineForm slug={slug} templates={templates ?? []} tags={tags} lists={smartListsFor(agendaOff)} savedFilters={savedFilters ?? []} keep={model ? describeConditions(model.filters) : undefined} modelo={model?.key} value={{ name: model?.name ?? "", template_id: first, audience: model ? { type: "novo", conditions: model.filters } : { type: "todos" }, schedule: model?.schedule ?? { mode: "agora" }, min_interval_days: model?.min_interval_days ?? null, date: "", time: "09:00" }} /></Card>
    </div>
  );
}
