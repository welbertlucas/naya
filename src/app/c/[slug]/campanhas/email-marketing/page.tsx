import Link from "next/link";
import { saveLogoTone, saveSender } from "./actions";
import { Card, Empty, Field, NoAccess, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getSender, senderPolicy, senderProblem } from "@/lib/email-marketing";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

// Marketing Digital → E-mail Marketing: remetente da empresa (vale para todas as máquinas de e-mail) e templates.
export default async function EmailSettings({ params, searchParams }: PageProps<"/c/[slug]/campanhas/email-marketing">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="E-mail Marketing" />;
  const supabase = await createClient();
  const policy = senderPolicy();
  const allowed = policy.allowed;
  const sharedDomain = policy.shared[0];
  const [sender, { data: templates }, { data: machines }, { data: stepMachines }] = await Promise.all([
    getSender(supabase, client.id),
    supabase.from("email_templates").select("id, name, subject, active, is_default, archived_at").eq("client_id", client.id).order("is_default", { ascending: false }).order("name"),
    supabase.from("automations").select("email_template_id, active").eq("client_id", client.id).eq("kind", "email_marketing").is("archived_at", null),
    supabase.from("automations").select("steps").eq("client_id", client.id).eq("kind", "personalizada").is("archived_at", null), // passos de e-mail das Máquinas
  ]);
  const usedBy = (id: string) =>
    (machines ?? []).filter((m) => m.email_template_id === id).length
    + (stepMachines ?? []).filter((m) => ((m.steps as { email_template_id?: string }[] | null) ?? []).some((st) => st.email_template_id === id)).length;
  const problem = senderProblem(sender, policy, slug);
  const live = (templates ?? []).filter((t) => !t.archived_at), archived = (templates ?? []).filter((t) => t.archived_at);

  return (
    <div className="flex flex-col gap-5">
      <Notice message={aviso} />
      <Card title="Envio individual" note="um e-mail para um contato, sem criar máquina"
        actions={<Link href={`/c/${slug}/campanhas/email-marketing/individual`} className={buttonClass}>Enviar a um contato</Link>}>
        <p className="text-sm text-muted">Usa o mesmo remetente, os mesmos templates e as mesmas regras de descadastro e limites. Também dá para começar pela ficha do contato.</p>
      </Card>
      <Card title="Logo no e-mail" note="vale para todos os e-mails de marketing">
        <p className="text-sm text-muted">Escolha qual versão do logo (Configurações → Kit da marca) aparece no cabeçalho do e-mail. Fundo escuro: cabeçalho na cor da marca, com o logo para fundo escuro. Fundo claro: cabeçalho branco, com o logo principal.</p>
        <form action={saveLogoTone} className="flex flex-wrap items-center gap-4 text-sm">
          <input type="hidden" name="slug" value={slug} />
          <label className="flex items-center gap-1.5"><input type="radio" name="logo_tone" value="escuro" defaultChecked={(sender?.logo_tone ?? "escuro") === "escuro"} /> Logo para fundo escuro</label>
          <label className="flex items-center gap-1.5"><input type="radio" name="logo_tone" value="claro" defaultChecked={sender?.logo_tone === "claro"} /> Logo para fundo claro</label>
          <button className={buttonClass}>Salvar logo</button>
        </form>
      </Card>
      <Card title="Remetente" note="vale para todas as máquinas de e-mail da empresa">
        <p className="text-sm text-muted">É o nome e o endereço que aparecem para o cliente quando ele recebe o e-mail. Não dá para mudar por máquina nem por template.</p>
        {problem ? <Notice tone="warn">{problem}</Notice> : <Notice tone="ok">Remetente pronto: o envio de e-mail está liberado.</Notice>}
        <form action={saveSender} className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <input type="hidden" name="slug" value={slug} />
          <Field label="Nome do remetente"><input name="from_name" required maxLength={80} defaultValue={sender?.from_name ?? client.name} className={inputClass} /></Field>
          <Field label="E-mail do remetente (From)"><input name="from_address" type="email" required defaultValue={sender?.from_address ?? (sharedDomain ? `${slug}@${sharedDomain}` : "")} className={inputClass} placeholder={sharedDomain ? `${slug}@${sharedDomain}` : allowed[0] ? `contato@${allowed[0]}` : "contato@seudominio.com.br"} /></Field>
          <Field label="Responder para (Reply-To, opcional)"><input name="reply_to" type="email" defaultValue={sender?.reply_to ?? ""} className={inputClass} placeholder="atendimento@suaempresa.com.br" /></Field>
          <div className="md:col-span-3 flex flex-col gap-2">
            <p className="text-xs text-muted">
              O endereço do remetente precisa ser de um domínio verificado no Resend{allowed.length ? <>: {allowed.map((d) => `@${d}`).join(", ")}</> : <> (a Naya ainda não liberou nenhum)</>}.
              {sharedDomain && <> No domínio compartilhado da Naya (@{sharedDomain}) o endereço é sempre <strong>{slug}@{sharedDomain}</strong>; domínio próprio, depois de verificado, tem endereço livre.</>} O Reply-To pode ser qualquer e-mail da empresa: é para onde vão as respostas dos clientes.
            </p>
            <button className={`${buttonClass} self-start`}>Salvar remetente</button>
          </div>
        </form>
      </Card>

      <Card title="Templates de e-mail" note="usados pelo E-mail Marketing e pelos passos de e-mail das Máquinas"
        actions={<Link href={`/c/${slug}/campanhas/email-marketing/modelo/novo`} className={buttonClass}>Novo template</Link>}>
        {live.length === 0 ? <Empty>Nenhum template.</Empty> : (
          <ul className="divide-y divide-line text-sm">
            {live.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="flex min-w-0 flex-col">
                  <span className="flex flex-wrap items-center gap-2 font-medium">{t.name}{t.is_default && <Pill tone="brand">Padrão da Naya</Pill>}{!t.active && <Pill tone="warn">Desativado</Pill>}</span>
                  <span className="truncate text-xs text-muted">Assunto: {t.subject} · usado em {usedBy(t.id)} máquina(s)</span>
                </div>
                <Link href={`/c/${slug}/campanhas/email-marketing/modelo/${t.id}`} className={ghostButtonClass}>Abrir</Link>
              </li>
            ))}
          </ul>
        )}
        {archived.length > 0 && (
          <details className="text-sm text-muted">
            <summary className="cursor-pointer">Arquivados ({archived.length})</summary>
            <ul className="mt-2 flex flex-col gap-1">
              {archived.map((t) => <li key={t.id}><Link href={`/c/${slug}/campanhas/email-marketing/modelo/${t.id}`} className="hover:underline">{t.name}</Link></li>)}
            </ul>
          </details>
        )}
      </Card>
    </div>
  );
}
