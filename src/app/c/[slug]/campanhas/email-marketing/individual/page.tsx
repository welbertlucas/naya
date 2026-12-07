import Link from "next/link";
import { redirect } from "next/navigation";
import { EmailIndividualForm } from "@/components/email-individual-form";
import { Card, NoAccess, Notice, PageHeader, ghostButtonClass } from "@/components/ui";
import { getBrand } from "@/lib/brand-kit-data";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { individualBlockMessage } from "@/lib/email-individual";
import { emailLogoFor } from "@/lib/email-marketing-rules";
import { getSender, senderPolicy, senderProblem } from "@/lib/email-marketing";
import { emailIneligibleReason } from "@/lib/email-marketing-rules";
import { createClient } from "@/lib/supabase/server";
import { contactVars } from "@/lib/templates";
import { permBlockedByModule } from "@/lib/module-access-data";

// Envio individual de E-mail Marketing (M5, docs/DESENHO_RADAR_CAMPANHAS.md): só pela ficha do contato (?contato=ID). Sem o contato, volta para Contatos.
export default async function IndividualEmail({ params, searchParams }: PageProps<"/c/[slug]/campanhas/email-marketing/individual">) {
  const { slug } = await params;
  const { contato, template } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="E-mail Marketing" moduleOff={await permBlockedByModule(client.id, "automacoes", "tela")} />;
  const supabase = await createClient();
  const base = `/c/${slug}/campanhas/email-marketing`;
  const contactId = typeof contato === "string" ? contato : "";

  // M5: o e-mail individual sai só pela ficha do contato; sem ?contato= não há lista para escolher aqui.
  if (!contactId) redirect(`/c/${slug}/contatos`);

  const back = `/c/${slug}/contatos/${contactId}`;
  const { data: c } = await supabase.from("contacts").select("id, name, email, opted_out_at, email_opted_out_at, merged_into").eq("id", contactId).eq("client_id", client.id).maybeSingle();
  const header = <PageHeader crumbs={[{ label: "E-mail Marketing", href: base }, { label: "Envio individual" }]} title="Enviar E-mail Marketing" />;
  if (!c || c.merged_into) return <div className="flex flex-col gap-4">{header}<Notice tone="bad">Contato não encontrado.</Notice></div>;

  const blocked = emailIneligibleReason(c);
  const [sender, { data: templates }, brand] = await Promise.all([
    getSender(supabase, client.id),
    supabase.from("email_templates").select("id, name, subject, body, button_label, button_url").eq("client_id", client.id).eq("active", true).is("archived_at", null).order("is_default", { ascending: false }).order("name"),
    getBrand(client.id),
  ]);
  const tone = sender?.logo_tone ?? "escuro";
  const senderIssue = senderProblem(sender, senderPolicy(), slug);
  const stop = blocked ? individualBlockMessage(blocked) : senderIssue ?? (templates?.length ? null : "Crie um template antes de enviar.");
  if (stop) return <div className="flex flex-col gap-4">{header}<Notice tone={blocked ? "bad" : "warn"}>{stop}</Notice><Link href={back} className={`${ghostButtonClass} self-start`}>Voltar ao contato</Link></div>;

  const vars = (await contactVars(client.id, [c.id])).get(c.id) ?? {};
  return (
    <div className="flex flex-col gap-4">
      {header}
      <Card>
        <EmailIndividualForm slug={slug} contact={{ id: c.id, name: c.name, email: c.email! }} templates={templates ?? []} vars={vars} companyName={client.name}
          primary={brand.colors.primary} logoUrl={emailLogoFor(brand, tone)} headerTone={tone} backHref={back} initialTemplateId={typeof template === "string" ? template : ""} />
      </Card>
    </div>
  );
}
