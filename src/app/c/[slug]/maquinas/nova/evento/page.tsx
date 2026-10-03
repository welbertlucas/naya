import { MachineForm } from "@/components/machine-form";
import { Card, NoAccess, Notice, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { emailServiceProblem } from "@/lib/email-marketing";
import { machineChannelStates } from "@/lib/maquinas-ui";
import { createClient } from "@/lib/supabase/server";

// Nova máquina: nasce desligada; só quem tem a permissão "automacoes" (Gerente e dono) chega aqui.
export default async function NovaMaquinaPage({ params, searchParams }: PageProps<"/c/[slug]/maquinas/nova/evento">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" />;
  const supabase = await createClient();
  const [{ data: channels }, { data: templates }] = await Promise.all([
    supabase.from("channels").select("kind, status").eq("client_id", client.id),
    supabase.from("email_templates").select("id, name, active").eq("client_id", client.id).is("archived_at", null).order("is_default", { ascending: false }).order("name"),
  ]);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Máquinas", href: `/c/${slug}/maquinas` }, { label: "Nova máquina", href: `/c/${slug}/maquinas#criar` }, { label: "Por evento" }]} title="Nova máquina por evento" subtitle="Algo acontece e a sequência de mensagens é disparada: escolha quando começa, por onde cada passo envia e o que dizer." />
      <Notice message={aviso} />
      <Card>
        <MachineForm slug={slug} channelStates={machineChannelStates(channels ?? [], !emailServiceProblem())} emailTemplates={templates ?? []}
          value={{ name: "", description: "", layer: "depois", trigger: "compareceu", channels: [], steps: [{ text: "", delay_minutes: 0 }] }} />
      </Card>
    </div>
  );
}
