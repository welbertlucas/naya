import Link from "next/link";
import { notFound } from "next/navigation";
import { archiveEmailMachine, restoreEmailMachine, toggleEmailMachine } from "../actions";
import { EmailMachineForm } from "@/components/email-machine-form";
import { Card, NoAccess, Notice, PageHeader, Pill, buttonClass, ghostButtonClass } from "@/components/ui";
import { tagsInUse } from "@/lib/campaigns";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { getSender, previewAudience, senderPolicy, senderProblem } from "@/lib/email-marketing";
import { EMAIL_LIMITS, isSchedule, machineAudience, scheduleLabel, type Schedule } from "@/lib/email-marketing-rules";
import { createClient } from "@/lib/supabase/server";
import { isModuleOff, permBlockedByModule } from "@/lib/module-access-data";
import { type Conditions, describeConditions, smartListsFor } from "@/lib/radar";

const RUN: Record<string, { label: string; tone: "ok" | "muted" | "bad" | "brand" }> = {
  enviado: { label: "Enviado", tone: "ok" }, pulado: { label: "Pulado", tone: "muted" }, falhou: { label: "Falhou", tone: "bad" },
  agendado: { label: "Na fila", tone: "brand" }, processando: { label: "Enviando", tone: "brand" }, cancelado: { label: "Cancelado", tone: "muted" },
};
const localParts = (iso: string, tz: string) => ({
  date: new Date(iso).toLocaleDateString("en-CA", { timeZone: tz }),
  time: new Date(iso).toLocaleTimeString("pt-BR", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }),
});

export default async function EmailMachinePage({ params, searchParams }: PageProps<"/c/[slug]/maquinas/email-marketing/[id]">) {
  const { slug, id } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" moduleOff={await permBlockedByModule(client.id, "automacoes", "tela")} />;
  const supabase = await createClient();
  const { data: m } = await supabase.from("automations").select("id, name, active, archived_at, audience, schedule, email_template_id, min_interval_days, next_run_at, last_run_at").eq("id", id).eq("client_id", client.id).eq("kind", "email_marketing").maybeSingle();
  if (!m) notFound();
  const audience = machineAudience(m.audience);
  const schedule: Schedule = isSchedule(m.schedule) ? m.schedule : { mode: "agora" };
  const agendaOff = await isModuleOff(client.id, "agenda", "ui:maquinas");
  const [{ data: templates }, tags, { data: savedFilters }, sender, preview, { data: execs }, { data: runs }, { data: counts }] = await Promise.all([
    supabase.from("email_templates").select("id, name, active").eq("client_id", client.id).is("archived_at", null).order("is_default", { ascending: false }).order("name"),
    tagsInUse(client.id),
    supabase.from("crm_filters").select("id, name").eq("client_id", client.id).order("name"),
    getSender(supabase, client.id),
    previewAudience(supabase, client.id, audience),
    supabase.from("email_marketing_executions").select("id, started_at, status, found, with_email, ineligible, queued, error").eq("automation_id", id).order("started_at", { ascending: false }).limit(10),
    supabase.from("automation_runs").select("id, status, reason, sent_at, due_at, contacts:contacts!automation_runs_contact_id_fkey(name, email)").eq("automation_id", id).order("created_at", { ascending: false }).limit(100),
    supabase.from("automation_runs").select("event_key, status").eq("automation_id", id).order("created_at", { ascending: false }).limit(5000),
  ]);
  const byExec = new Map<string, Record<string, number>>();
  for (const r of counts ?? []) { const e = byExec.get(String(r.event_key)) ?? {}; e[r.status] = (e[r.status] ?? 0) + 1; byExec.set(String(r.event_key), e); }
  const problem = senderProblem(sender, senderPolicy(), client.slug);
  const tpl = (templates ?? []).find((t) => t.id === m.email_template_id);
  const e = preview.estimate;
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: client.timezone, dateStyle: "short", timeStyle: "short" }) : "—");
  const at = schedule.mode === "agendado" ? localParts(schedule.at, client.timezone) : { date: "", time: "09:00" };
  const hidden = <><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} /></>;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Máquinas", href: `/c/${slug}/maquinas` }, { label: "Para um público", href: `/c/${slug}/maquinas?filtro=email` }, { label: m.name }]} title={m.name}
        pill={m.archived_at ? <Pill tone="muted">Arquivada</Pill> : m.active ? <Pill tone="ok">Ligada</Pill> : <Pill tone="muted">Desligada</Pill>}
        subtitle={`${scheduleLabel(schedule, client.timezone)} · Template: ${tpl?.name ?? "—"}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {m.archived_at ? <form action={restoreEmailMachine}>{hidden}<button className={ghostButtonClass}>Restaurar</button></form> : (
              <>
                <a href="#editar" className={ghostButtonClass}>Editar</a>
                <form action={toggleEmailMachine}>{hidden}<input type="hidden" name="active" value={m.active ? "false" : "true"} />
                  <button className={m.active ? ghostButtonClass : buttonClass}>{m.active ? "Desligar" : schedule.mode === "agora" ? `Ligar e enviar agora (${e.willSend})` : "Ligar"}</button>
                </form>
                <form action={archiveEmailMachine}>{hidden}<button className={ghostButtonClass}>Arquivar</button></form>
              </>
            )}
          </div>
        } />
      <Notice message={aviso} />
      {problem && <Notice tone="warn">{problem} <Link href={`/c/${slug}/campanhas/email-marketing`} className="underline">Abrir Marketing Digital › E-mail Marketing</Link></Notice>}
      {tpl && !tpl.active && <Notice tone="warn">O template desta máquina está desativado: os envios ficam “pulados — Template desativado” até você escolher outro.</Notice>}

      <Card title="Quem vai receber" note="estimativa agora; cada rodada confere tudo de novo na hora de enviar">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([["Contatos encontrados", e.found], ["Com e-mail válido", e.withEmail], ["Inelegíveis / descadastrados", e.ineligible], ["Serão enviados", e.willSend]] as const).map(([label, v]) => (
            <div key={label} className="rounded-xl border border-line bg-ground p-3"><span className="text-xs text-muted">{label}</span><div className="font-display text-2xl font-bold tabular-nums">{v}</div></div>
          ))}
        </div>
        {e.truncated && <p className="text-xs text-warn">O público passa de {EMAIL_LIMITS.perExecution} contatos: cada rodada envia só para os {EMAIL_LIMITS.perExecution} mais recentes.</p>}
        {Object.keys(preview.reasons).length > 0 && (
          <ul className="text-xs text-muted">{Object.entries(preview.reasons).map(([why, n]) => <li key={why}>{n} × {why}</li>)}</ul>
        )}
        <details className="text-sm">
          <summary className="cursor-pointer text-accent">Ver os contatos elegíveis{preview.eligible.length ? ` (primeiros ${preview.eligible.length})` : ""}</summary>
          {preview.eligible.length === 0 ? <p className="mt-2 text-muted">Ninguém elegível com esses filtros.</p> : (
            <ul className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 md:grid-cols-2">
              {preview.eligible.map((c) => <li key={c.id}><Link href={`/c/${slug}/contatos/${c.id}`} className="hover:underline">{c.name ?? "Sem nome"}</Link> <span className="text-xs text-muted">{c.email}</span></li>)}
            </ul>
          )}
        </details>
      </Card>

      <Card id="editar" title="Editar máquina" note={m.active ? "desligue a máquina para editar" : "público, quando manda e template: valem para as próximas rodadas; o histórico fica como está"}>
        <EmailMachineForm slug={slug} templates={templates ?? []} tags={tags} lists={smartListsFor(agendaOff)} savedFilters={savedFilters ?? []} keep={audience.type === "novo" ? describeConditions(audience.conditions as Conditions) : undefined} disabled={m.active || !!m.archived_at}
          value={{ id, name: m.name, template_id: m.email_template_id ?? "", audience, schedule, min_interval_days: m.min_interval_days, date: at.date, time: at.time }} />
      </Card>

      <Card title="Rodadas" note={m.active && m.next_run_at ? `próxima: ${when(m.next_run_at)}` : undefined}>
        {(execs ?? []).length === 0 ? <p className="text-sm text-muted">Nenhuma rodada ainda.</p> : (
          <ul className="divide-y divide-line text-sm">
            {(execs ?? []).map((x) => {
              const c = byExec.get(x.id) ?? {};
              return (
                <li key={x.id} className="flex flex-col gap-0.5 py-2">
                  <span><strong>{when(x.started_at)}</strong> · {x.status === "falhou" ? "falhou" : x.status === "em_andamento" ? "em andamento" : "aberta"} — encontrados {x.found}, com e-mail {x.with_email}, inelegíveis {x.ineligible}, na fila {x.queued}</span>
                  <span className="text-xs text-muted">Enviados {c.enviado ?? 0} · pulados {c.pulado ?? 0} · falhas {c.falhou ?? 0} · na fila {(c.agendado ?? 0) + (c.processando ?? 0)}</span>
                  {x.error && <span className="text-xs text-warn">{x.error}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Histórico por contato" note="os 100 mais recentes">
        {(runs ?? []).length === 0 ? <p className="text-sm text-muted">Nenhum envio ainda.</p> : (
          <ul className="divide-y divide-line text-sm">
            {(runs ?? []).map((r) => {
              const st = RUN[r.status] ?? { label: r.status, tone: "muted" as const };
              const c = r.contacts as unknown as { name: string | null; email: string | null } | null;
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <Pill tone={st.tone}>{st.label}</Pill>
                  <span className="font-medium">{c?.name ?? "Contato"}</span>
                  <span className="text-xs text-muted">{c?.email}</span>
                  <span className="text-xs text-muted">{r.sent_at ? `enviado ${when(r.sent_at)}` : ""}</span>
                  {r.reason && <span className="text-xs text-muted">— {r.reason}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
