import { notFound } from "next/navigation";
import { duplicateTemplate, restoreDefaultTemplate, setTemplateState } from "../../actions";
import { EmailTemplateForm } from "@/components/email-template-form";
import { Card, NoAccess, Notice, PageHeader, Pill, ghostButtonClass } from "@/components/ui";
import { getBrand } from "@/lib/brand-kit-data";
import { emailLogoFor, templateInStepsFilter } from "@/lib/email-marketing-rules";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { getSender } from "@/lib/email-marketing";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

export default async function EmailTemplatePage({ params, searchParams }: PageProps<"/c/[slug]/campanhas/email-marketing/modelo/[id]">) {
  const { slug, id } = await params;
  const { aviso, confirmar } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="E-mail Marketing" moduleOff={await permBlockedByModule(client.id, "automacoes", "tela")} />;
  const supabase = await createClient();
  const [{ data: t }, { data: usingMk }, { data: usingSteps }, brand, sender] = await Promise.all([
    supabase.from("email_templates").select("id, name, subject, body, button_label, button_url, active, is_default, archived_at").eq("id", id).eq("client_id", client.id).maybeSingle(),
    supabase.from("automations").select("id, name, active").eq("client_id", client.id).eq("kind", "email_marketing").eq("email_template_id", id).is("archived_at", null),
    supabase.from("automations").select("id, name, active").eq("client_id", client.id).eq("kind", "personalizada").contains("steps", templateInStepsFilter(id)).is("archived_at", null),
    getBrand(client.id),
    getSender(supabase, client.id),
  ]);
  const { data: references } = await supabase.from("contacts").select("id, name").eq("client_id", client.id).is("merged_into", null).order("created_at", { ascending: false }).limit(30);
  const using = [...(usingMk ?? []), ...(usingSteps ?? [])];
  if (!t) notFound();
  const hidden = <><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} /></>;
  const action = confirmar === "arquivar" ? "arquivar" : confirmar === "desativar" ? "desativar" : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader crumbs={[{ label: "E-mail Marketing", href: `/c/${slug}/campanhas/email-marketing` }, { label: t.name }]} title={t.name}
        pill={<>{t.is_default && <Pill tone="brand">Padrão da Naya</Pill>}{t.archived_at ? <Pill tone="muted">Arquivado</Pill> : !t.active && <Pill tone="warn">Desativado</Pill>}</>}
        actions={
          <div className="flex flex-wrap gap-2">
            <form action={duplicateTemplate}>{hidden}<button className={ghostButtonClass}>Duplicar</button></form>
            {t.is_default && <form action={restoreDefaultTemplate}>{hidden}<button className={ghostButtonClass}>Restaurar original</button></form>}
            {(t.archived_at || !t.active) && <form action={setTemplateState}>{hidden}<input type="hidden" name="action" value="reativar" /><button className={ghostButtonClass}>Reativar</button></form>}
            {!t.is_default && t.active && <form action={setTemplateState}>{hidden}<input type="hidden" name="action" value="desativar" /><button className={ghostButtonClass}>Desativar</button></form>}
            {!t.is_default && !t.archived_at && <form action={setTemplateState}>{hidden}<input type="hidden" name="action" value="arquivar" /><button className={ghostButtonClass}>Arquivar</button></form>}
          </div>
        } />
      <Notice message={aviso} />
      {action && (
        <Card title={`Confirmar: ${action === "arquivar" ? "arquivar" : "desativar"} este template`}>
          <p className="text-sm">
            {using.filter((m) => m.active).length
              ? <>Estas máquinas ligadas usam este template: <strong>{using.filter((m) => m.active).map((m) => m.name).join(", ")}</strong>. Elas deixam de enviar e-mail (cada contato fica como “pulado — Template desativado”) até você escolher outro template. Os outros canais não são afetados.</>
              : <>Nenhuma máquina ligada usa este template.</>}
          </p>
          <form action={setTemplateState} className="flex gap-2">{hidden}<input type="hidden" name="action" value={action} /><input type="hidden" name="confirm" value="1" />
            <button className={ghostButtonClass}>Sim, {action === "arquivar" ? "arquivar" : "desativar"}</button>
          </form>
        </Card>
      )}
      {using.length > 0 && <p className="text-xs text-muted">Usado por: {using.map((m) => m.name).join(", ")}.</p>}
      <Card>
        <EmailTemplateForm slug={slug} companyName={client.name} primary={brand.colors.primary} logoUrl={emailLogoFor(brand, sender?.logo_tone ?? "escuro")} headerTone={sender?.logo_tone ?? "escuro"} disabled={!!t.archived_at} references={references ?? []}
          value={{ id: t.id, name: t.name, subject: t.subject, body: t.body, button_label: t.button_label ?? "", button_url: t.button_url ?? "" }} />
      </Card>
    </div>
  );
}
