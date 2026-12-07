import { MachineForm } from "@/components/machine-form";
import { Card, NoAccess, Notice, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { emailServiceProblem } from "@/lib/email-marketing";
import { isAgendaTrigger, machineModel } from "@/lib/maquinas-rules";
import { isModuleOff, permBlockedByModule } from "@/lib/module-access-data";
import { machineChannelStates } from "@/lib/maquinas-ui";
import { createClient } from "@/lib/supabase/server";

// Nova máquina: nasce desligada; só quem tem a permissão "automacoes" (Gerente e dono) chega aqui.
export default async function NovaMaquinaPage({ params, searchParams }: PageProps<"/c/[slug]/maquinas/nova/evento">) {
  const { slug } = await params;
  const { aviso, modelo } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" moduleOff={await permBlockedByModule(client.id, "automacoes", "tela")} />;
  const agendaOff = await isModuleOff(client.id, "agenda", "ui:maquinas");
  const picked = machineModel(typeof modelo === "string" ? modelo : undefined);
  const model = picked && !(agendaOff && isAgendaTrigger(picked.trigger)) ? picked : null; // M6: modelo de agendamento não abre sem a Agenda
  const supabase = await createClient();
  const [{ data: channels }, { data: templates }] = await Promise.all([
    supabase.from("channels").select("kind, status, settings").eq("client_id", client.id),
    supabase.from("email_templates").select("id, name, active").eq("client_id", client.id).is("archived_at", null).order("is_default", { ascending: false }).order("name"),
  ]);
  // M4: o modelo pode sugerir um passo de e-mail. Só entra com o e-mail pronto e um template ativo; a pessoa remove o passo se não quiser.
  const emailTemplate = (templates ?? []).find((t) => t.active)?.id;
  const emailStep = model?.suggestEmailStep && !emailServiceProblem() && emailTemplate ? { delay_minutes: model.suggestEmailStep.delay_minutes, text: "", channels: ["email"], email_template_id: emailTemplate } : null;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Máquinas", href: `/c/${slug}/maquinas` }, { label: "Nova máquina", href: `/c/${slug}/maquinas#criar` }, { label: "Por evento" }]} title="Nova máquina por evento" subtitle={model ? `Começando pelo modelo “${model.name}”: confira o texto, escolha os canais e salve. A máquina nasce desligada.${emailStep ? " O último passo é um e-mail sugerido: confira o template ou use “Remover passo” se não quiser." : ""}` : "Algo acontece e a sequência de mensagens é disparada: escolha quando começa, por onde cada passo envia e o que dizer."} />
      <Notice message={aviso} />
      <Card>
        <MachineForm slug={slug} agendaOff={agendaOff} channelStates={machineChannelStates(channels ?? [], !emailServiceProblem())} emailTemplates={templates ?? []}
          value={model
            ? { name: model.name, description: model.description, layer: model.layer, trigger: model.trigger, channels: [], steps: emailStep ? [...model.steps, emailStep] : model.steps, stop_when: model.stop_when, cooldown_days: model.cooldown_days }
            : { name: "", description: "", layer: "depois", trigger: agendaOff ? "conversa_encerrada" : "compareceu", channels: [], steps: [{ text: "", delay_minutes: 0 }] }} />
      </Card>
    </div>
  );
}
