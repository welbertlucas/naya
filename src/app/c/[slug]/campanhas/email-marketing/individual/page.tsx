import Link from "next/link";
import { EmailIndividualForm } from "@/components/email-individual-form";
import { Card, Empty, NoAccess, Notice, PageHeader, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getBrand } from "@/lib/brand-kit-data";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { individualBlockMessage } from "@/lib/email-individual";
import { emailLogoFor } from "@/lib/email-marketing-rules";
import { getSender, senderPolicy, senderProblem } from "@/lib/email-marketing";
import { emailIneligibleReason } from "@/lib/email-marketing-rules";
import { createClient } from "@/lib/supabase/server";
import { contactVars } from "@/lib/templates";

// E-mail Marketing → Envio individual. Uma única tela para os dois caminhos: vindo da ficha do contato (?contato=ID) ou escolhendo o contato aqui.
export default async function IndividualEmail({ params, searchParams }: PageProps<"/c/[slug]/campanhas/email-marketing/individual">) {
  const { slug } = await params;
  const { contato, q, template } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="E-mail Marketing" />;
  const supabase = await createClient();
  const base = `/c/${slug}/campanhas/email-marketing`;
  const contactId = typeof contato === "string" ? contato : "";

  if (!contactId) {
    const term = (typeof q === "string" ? q : "").trim().slice(0, 80).replace(/[%,()]/g, " ");
    let query = supabase.from("contacts").select("id, name, email").eq("client_id", client.id).is("merged_into", null).order("name").limit(30);
    if (term) query = query.or(`name.ilike.%${term}%,email.ilike.%${term}%,phone.ilike.%${term}%`);
    const { data: rows } = await query;
    return (
      <div className="flex flex-col gap-4">
        <PageHeader crumbs={[{ label: "E-mail Marketing", href: base }, { label: "Envio individual" }]} title="Envio individual" subtitle="Escolha o contato que vai receber o e-mail." />
        <Card>
          <form className="mb-3 flex gap-2"><input name="q" defaultValue={term} placeholder="Buscar por nome, telefone ou e-mail" aria-label="Buscar contato" className={`${inputClass} w-full`} /><button className={buttonClass}>Buscar</button></form>
          {rows?.length ? (
            <ul className="divide-y divide-line text-sm">
              {rows.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{c.name ?? "Sem nome"} <span className="text-muted">{c.email ?? "sem e-mail"}</span></span>
                  <Link href={`${base}/individual?contato=${c.id}`} className={ghostButtonClass}>Escolher</Link>
                </li>
              ))}
            </ul>
          ) : <Empty>Nenhum contato encontrado.</Empty>}
        </Card>
      </div>
    );
  }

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
