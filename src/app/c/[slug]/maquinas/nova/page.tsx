import { MachineForm } from "@/components/machine-form";
import { Card, NoAccess, Notice, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { machineChannelStates } from "@/lib/maquinas-ui";
import { createClient } from "@/lib/supabase/server";

// Nova máquina: nasce desligada; só quem tem a permissão "automacoes" (Gerente e dono) chega aqui.
export default async function NovaMaquinaPage({ params, searchParams }: PageProps<"/c/[slug]/maquinas/nova">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" />;
  const { data: channels } = await (await createClient()).from("channels").select("kind, status").eq("client_id", client.id);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Máquinas", href: `/c/${slug}/maquinas` }, { label: "Nova máquina" }]} title="Nova máquina" subtitle="Uma rotina sua: escolha quando começa, por onde envia e o que dizer." />
      <Notice message={aviso} />
      <Card>
        <MachineForm slug={slug} channelStates={machineChannelStates(channels ?? [])}
          value={{ name: "", description: "", layer: "depois", trigger: "compareceu", channels: [], steps: [{ text: "", delay_minutes: 0 }] }} />
      </Card>
    </div>
  );
}
