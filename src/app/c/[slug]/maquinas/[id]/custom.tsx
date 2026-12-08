import { archiveMachine, restoreMachine, toggleAutomation } from "../actions";
import { MachineForm } from "@/components/machine-form";
import { Card, ChannelBadge, Notice, PageHeader, Pill, ghostButtonClass } from "@/components/ui";
import { emailServiceProblem } from "@/lib/email-marketing";
import { AGENDA_OFF_MESSAGE, MACHINE_TRIGGERS, delayLabel, isAgendaTrigger, isMachineTrigger, type MachineStep } from "@/lib/maquinas-rules";
import { isModuleOff } from "@/lib/module-access-data";
import { machineChannelStates } from "@/lib/maquinas-ui";
import { summarizeRuns } from "@/lib/automacoes-board";
import { daysAgoIso } from "@/lib/period";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

const RUN_LABEL: Record<string, { label: string; tone: "ok" | "muted" | "warn" | "brand" }> = {
  enviado: { label: "Enviada", tone: "ok" }, agendado: { label: "Na fila", tone: "brand" }, processando: { label: "Processando", tone: "brand" },
  pulado: { label: "Pulada", tone: "warn" }, cancelado: { label: "Cancelada", tone: "muted" }, falhou: { label: "Falhou", tone: "warn" },
  fora_da_janela: { label: "Fora da janela de 24h", tone: "warn" }, envio_incerto: { label: "Envio incerto", tone: "warn" },
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : "—");

// Uma máquina criada pelo usuário: estado, ações (ligar/desligar, arquivar/restaurar), edição e histórico com uma linha por
// tentativa (cada canal tem a sua).
export async function CustomMachine({ slug, clientId, id, aviso }: { slug: string; clientId: string; id: string; aviso?: string }) {
  const supabase = await createClient();
  const [{ data: a }, { data: channels }, { data: templates }, { data: stats }, { data: runs }] = await Promise.all([
    supabase.from("automations").select("id, name, description, layer, trigger_event, channels, steps, stop_when, cooldown_days, active, archived_at, archived_by_name, created_by_name, updated_by_name, updated_at").eq("id", id).eq("client_id", clientId).eq("kind", "personalizada").maybeSingle(),
    supabase.from("channels").select("kind, status, settings").eq("client_id", clientId),
    supabase.from("email_templates").select("id, name, active, archived_at").eq("client_id", clientId).order("is_default", { ascending: false }).order("name"),
    supabase.rpc("automation_stats", { target: clientId, since: daysAgoIso(30) }),
    supabase.from("automation_runs").select("id, status, due_at, sent_at, reason, channel, step, contacts:contacts!automation_runs_contact_id_fkey(name)").eq("automation_id", id).eq("client_id", clientId).order("created_at", { ascending: false }).limit(40),
  ]);
  if (!a) return null;
  const agendaOff = await isModuleOff(clientId, "agenda", "ui:maquinas");
  const blocked = agendaOff && isAgendaTrigger(a.trigger_event); // M6: sem botão de ligar
  const s = summarizeRuns(((stats ?? []) as { automation_id: string; status: string; n: number }[]).filter((x) => x.automation_id === id));
  const steps = (a.steps as MachineStep[] | null) ?? [];
  const tplOff = new Set((templates ?? []).filter((t) => !t.active || t.archived_at).map((t) => t.id as string));
  const tplName = new Map((templates ?? []).map((t) => [t.id as string, `${t.name}${t.active && !t.archived_at ? "" : " (desativado)"}`]));
  const back = `/${id}`;
  const archived = !!a.archived_at;
  const trigger = a.trigger_event && isMachineTrigger(a.trigger_event) ? MACHINE_TRIGGERS[a.trigger_event].label : a.trigger_event;
  const hidden = (<><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={a.id} /><input type="hidden" name="back" value={back} /></>);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Máquinas", href: `/c/${slug}/maquinas` }, { label: a.name }]} title={a.name} pill={archived ? <Pill tone="muted">Arquivada</Pill> : undefined}
        actions={archived ? (
          <form action={restoreMachine}>{hidden}<button className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">Restaurar</button></form>
        ) : (
          <div className="flex gap-2">
            <a href="#editar" className={ghostButtonClass}>Editar</a>
            {!blocked && <form action={toggleAutomation}>{hidden}<input type="hidden" name="active" value={String(!a.active)} />
              <button className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">{a.active ? "Desligar" : "Ligar"}</button></form>}
            <form action={archiveMachine}>{hidden}<button className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-bad hover:bg-ground">Arquivar</button></form>
          </div>
        )} />
      <Notice message={aviso} />
      {blocked && <Notice tone="warn">{AGENDA_OFF_MESSAGE} Ela não envia nada enquanto a Agenda estiver desligada. Para usar, troque o “Quando começa” por um gatilho que não dependa de agendamento.</Notice>}

      <Card title="Como funciona">
        <div className="flex items-center gap-2 text-sm">
          <span className={`size-2.5 rounded-full ${a.active ? "bg-ok" : "bg-muted"}`} />
          <span>{archived ? `Arquivada${a.archived_by_name ? ` por ${a.archived_by_name}` : ""}: nada novo é enviado. O histórico fica guardado.` : a.active ? "Ligada" : "Desligada"}</span>
        </div>
        {a.description && <p className="text-sm text-muted">{a.description}</p>}
        <div className="text-sm"><span className="text-xs text-muted">Quando começa</span><div>{trigger}</div></div>
        <ol className="flex flex-col divide-y divide-line rounded-xl border border-line text-sm">
          {steps.map((st, i) => {
            const offTemplate = st.email_template_id && tplOff.has(st.email_template_id);
            return (
              <li key={i} className="flex flex-col gap-1.5 p-3">
                <span className="flex flex-wrap items-baseline gap-x-2"><b>Passo {i + 1}</b><span className="text-xs text-muted">Quando manda: {delayLabel(st.delay_minutes)}</span></span>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted">Por onde sai:</span>
                  {(st.channels ?? ((a.channels as string[] | null) ?? [])).map((k) => <ChannelBadge key={k} kind={k} />)}
                </span>
                {st.email_template_id && (
                  <span className="text-xs text-muted">Template do e-mail: {tplName.get(st.email_template_id) ?? "não encontrado"}</span>
                )}
                {offTemplate && (
                  <span role="alert" className="rounded-lg bg-warn-soft px-3 py-1.5 text-xs text-warn">
                    Template desativado: o e-mail deste passo fica pulado até você escolher outro ou reativar o template em Marketing Digital › E-mail Marketing.
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        <p className="text-xs text-muted">
          Últimos 30 dias: {s.sent} {plural(s.sent, "enviada", "enviadas")}, {s.skipped} {plural(s.skipped, "pulada", "puladas")}, {s.failed} com falha, {s.queued} na fila{s.outsideWindow ? `, ${s.outsideWindow} fora da janela de 24h` : ""}{s.uncertain ? `, ${s.uncertain} com envio incerto` : ""}.
          {a.created_by_name ? ` Criada por ${a.created_by_name}.` : ""}{a.updated_by_name ? ` Última alteração: ${a.updated_by_name}, ${when(a.updated_at)}.` : ""}
        </p>
      </Card>

      {!archived && (
        <Card id="editar" title="Editar máquina" note="Quando começa, por onde sai e quando manda: as mudanças valem para os próximos eventos; o que já aconteceu e o histórico ficam como estão (só o texto vale também para a fila)">
          <MachineForm slug={slug} agendaOff={agendaOff} channelStates={machineChannelStates(channels ?? [], !emailServiceProblem())}
            emailTemplates={(templates ?? []).filter((t) => !t.archived_at).map((t) => ({ id: t.id as string, name: t.name as string, active: !!t.active }))} value={{
            id: a.id, name: a.name, description: a.description ?? "", layer: a.layer ?? "depois", trigger: a.trigger_event ?? "compareceu",
            channels: (a.channels as string[] | null) ?? [], steps, stop_when: (a.stop_when as string[] | null) ?? [], cooldown_days: (a.cooldown_days as number | null) ?? null,
          }} />
        </Card>
      )}

      <Card title="Histórico" note="uma linha por tentativa, com o canal">
        {(runs ?? []).length === 0 ? <p className="text-sm text-muted">Nenhum envio ainda.</p> : (
          <ul className="divide-y divide-line text-sm">
            {(runs ?? []).map((r) => {
              const st = RUN_LABEL[r.status] ?? { label: r.status, tone: "muted" as const };
              const contact = (r.contacts as unknown as { name: string | null } | null)?.name ?? "Contato";
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <Pill tone={st.tone}>{st.label}</Pill>
                  <span className="font-medium">{contact}</span>
                  {r.channel && <ChannelBadge kind={r.channel} />}
                  <span className="text-xs text-muted">passo {r.step + 1} · {r.sent_at ? `enviada ${when(r.sent_at)}` : `prevista ${when(r.due_at)}`}</span>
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
