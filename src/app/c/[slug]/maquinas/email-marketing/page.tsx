import Link from "next/link";
import { Card, Empty, NoAccess, Notice, PageHeader, Pill, buttonClass } from "@/components/ui";
import { getSender, senderPolicy, senderProblem } from "@/lib/email-marketing";
import { describeFilters, isMarketingFilters, isSchedule, scheduleLabel } from "@/lib/email-marketing-rules";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

// Máquinas → E-mail Marketing: as máquinas que enviam só por e-mail para um público escolhido por filtros.
export default async function EmailMarketingPage({ params, searchParams }: PageProps<"/c/[slug]/maquinas/email-marketing">) {
  const { slug } = await params;
  const { aviso, arquivadas } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" />;
  const supabase = await createClient();
  const [{ data: rows }, { data: templates }, sender] = await Promise.all([
    supabase.from("automations").select("id, name, active, audience, schedule, email_template_id, next_run_at, last_run_at, archived_at").eq("client_id", client.id).eq("kind", "email_marketing").order("created_at"),
    supabase.from("email_templates").select("id, name, active").eq("client_id", client.id),
    getSender(supabase, client.id),
  ]);
  const showArchived = arquivadas === "1";
  const machines = (rows ?? []).filter((m) => (showArchived ? !!m.archived_at : !m.archived_at));
  const archivedCount = (rows ?? []).filter((m) => m.archived_at).length;
  const tpl = new Map((templates ?? []).map((t) => [t.id, t]));
  const problem = senderProblem(sender, senderPolicy(), client.slug);
  const base = `/c/${slug}/maquinas/email-marketing`;
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: client.timezone, dateStyle: "short", timeStyle: "short" }) : "—");

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="E-mail Marketing" subtitle="Máquinas que enviam só por e-mail, para quem você escolher por filtros."
        crumbs={[{ label: "Máquinas", href: `/c/${slug}/maquinas` }, { label: "E-mail Marketing" }]}
        actions={<Link href={`${base}/nova`} className={buttonClass}>Nova máquina de e-mail</Link>} />
      <Notice message={aviso} />
      {problem && <Notice tone="warn">{problem} <Link href={`/c/${slug}/configuracoes/email`} className="underline">Abrir Configurações → E-mail</Link></Notice>}
      {(archivedCount > 0 || showArchived) && (
        <p className="text-sm">{showArchived ? <Link href={base} className="text-accent hover:underline">← Voltar às máquinas</Link> : <Link href={`${base}?arquivadas=1`} className="text-accent hover:underline">Ver arquivadas ({archivedCount})</Link>}</p>
      )}
      {machines.length === 0 ? <Card><Empty>{showArchived ? "Nenhuma máquina arquivada." : "Nenhuma máquina de e-mail ainda. Crie a primeira: escolha o template, o público e quando enviar."}</Empty></Card> : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {machines.map((m) => {
            const t = m.email_template_id ? tpl.get(m.email_template_id) : null;
            return (
              <Link key={m.id} href={`${base}/${m.id}`} className={`flex flex-col gap-2 rounded-xl border bg-surface p-4 text-sm shadow-sm hover:border-accent ${m.active ? "border-accent/40" : "border-line"}`}>
                <div className="flex items-start justify-between gap-2">
                  <span className="font-display text-base font-semibold">{m.name}</span>
                  {m.archived_at ? <Pill tone="muted">Arquivada</Pill> : m.active ? <Pill tone="ok">Ligada</Pill> : <Pill tone="muted">Desligada</Pill>}
                </div>
                <span className="text-xs text-muted">Público: {isMarketingFilters(m.audience) ? describeFilters(m.audience) : "—"}</span>
                <span className="text-xs text-muted">{isSchedule(m.schedule) ? scheduleLabel(m.schedule, client.timezone) : ""}</span>
                <span className="text-xs text-muted">Template: {t?.name ?? "—"}{t && !t.active ? " (desativado)" : ""}</span>
                <span className="text-xs text-muted">Última rodada: {when(m.last_run_at)}{m.active && m.next_run_at ? ` · próxima: ${when(m.next_run_at)}` : ""}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
