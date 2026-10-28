import { Notice } from "@/components/ui";
import { WhatsAppTemplates } from "@/components/whatsapp-templates";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { isModuleOff } from "@/lib/module-access-data";
import { exampleVars, variablesFor } from "@/lib/templates";
import { createClient } from "@/lib/supabase/server";

// Modelos do WhatsApp (R4, docs/DESENHO_RADAR_CAMPANHAS.md): antes eram "Modelos de mensagem" no Radar. Editar continua exigindo o acesso ao Radar (regra do banco).
export default async function WhatsAppTemplatesPage({ params, searchParams }: PageProps<"/c/[slug]/campanhas/modelos">) {
  const { slug } = await params;
  const sp = await searchParams;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  const supabase = await createClient();
  const [{ data: templates }, agendaOff] = await Promise.all([
    supabase.from("message_templates").select("id, name, purpose, category, status, body, image_url, updated_by, updated_at").eq("client_id", client.id).eq("active", true).order("name"),
    isModuleOff(client.id, "agenda", "ui:modelos"),
  ]);
  const vars = variablesFor(agendaOff).map(({ key, label }) => ({ key, label }));
  return (
    <div className="flex flex-col gap-5">
      <Notice message={typeof sp.aviso === "string" ? sp.aviso : undefined} />
      <WhatsAppTemplates
        slug={slug} clientId={client.id} templates={templates ?? []} vars={vars} example={{ ...exampleVars, empresa: client.name }}
        agendaOff={agendaOff} canEdit={hasPerm(perms, "radar")}
      />
    </div>
  );
}
