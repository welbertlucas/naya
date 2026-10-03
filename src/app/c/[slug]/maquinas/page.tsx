import Link from "next/link";
import { AUTOMATION_INFO, BOARD_LAYERS, BOARD_ORDER, COMING_SOON, summarizeRuns } from "@/lib/automacoes-board";
import { Card, ChannelBadge, MailIcon, NoAccess, Notice, PageHeader, Pill, buttonClass, ghostButtonClass } from "@/components/ui";
import { EMAIL_MACHINE_MODELS, describeFilters, isMarketingFilters, isSchedule, scheduleLabel } from "@/lib/email-marketing-rules";
import { MACHINE_TRIGGERS, isMachineTrigger } from "@/lib/maquinas-rules";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { daysAgoIso } from "@/lib/period";
import { createClient } from "@/lib/supabase/server";

type Row = { id: string; kind: string; active: boolean; steps: { text?: string }[] | null; survey_id: string | null };
type Stat = { automation_id: string; status: string; n: number };
type Custom = { id: string; name: string; active: boolean; layer: string; trigger_event: string; channels: string[]; archived_at: string | null };
type Email = { id: string; name: string; active: boolean; audience: unknown; schedule: unknown; archived_at: string | null };
type Run = { id: string; automation_id: string; status: string; reason: string | null; sent_at: string | null; due_at: string; channel: string | null; contacts: { name: string | null } | null };

const FILTERS = [
  { key: "todas", label: "Todas" },
  { key: "jornada", label: "Jornada" },
  { key: "email", label: "E-mail Marketing" },
  { key: "arquivadas", label: "Arquivadas" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];
const COLS: Record<number, string> = { 1: "xl:grid-cols-1 xl:max-w-xl", 5: "xl:grid-cols-3", 6: "xl:grid-cols-3" };
const RUN_LABEL: Record<string, { label: string; tone: "ok" | "muted" | "warn" | "brand" }> = {
  enviado: { label: "Enviada", tone: "ok" }, concluido: { label: "Concluída", tone: "ok" }, agendado: { label: "Na fila", tone: "brand" }, processando: { label: "Processando", tone: "brand" },
  pulado: { label: "Pulada", tone: "warn" }, cancelado: { label: "Cancelada", tone: "muted" }, falhou: { label: "Falhou", tone: "warn" },
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : "—");

// Máquinas: um módulo só. As rotinas por evento (as de sistema e as criadas pelo usuário) e as máquinas "para um público"
// (E-mail Marketing) ficam no mesmo quadro, em 6 camadas, com um único botão de criação e um histórico integrado.
export default async function MaquinasPage({ params, searchParams }: PageProps<"/c/[slug]/maquinas">) {
  const { slug } = await params;
  const { aviso, filtro } = await searchParams;
  const filter: FilterKey = FILTERS.some((f) => f.key === filtro) ? (filtro as FilterKey) : "todas";
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" />;
  const supabase = await createClient();
  const since = daysAgoIso(30);
  const [{ data: rows }, { data: stats }, { data: customRows }, { data: emailRows }, { data: runRows }] = await Promise.all([
    supabase.from("automations").select("id, kind, active, steps, survey_id").eq("client_id", client.id).eq("managed", true),
    supabase.rpc("automation_stats", { target: client.id, since }),
    supabase.from("automations").select("id, name, active, layer, trigger_event, channels, archived_at").eq("client_id", client.id).eq("kind", "personalizada").order("created_at"),
    supabase.from("automations").select("id, name, active, audience, schedule, archived_at").eq("client_id", client.id).eq("kind", "email_marketing").order("created_at"),
    supabase.from("automation_runs").select("id, automation_id, status, reason, sent_at, due_at, channel, contacts:contacts!automation_runs_contact_id_fkey(name)").eq("client_id", client.id).order("created_at", { ascending: false }).limit(15),
  ]);
  const customs = (customRows ?? []) as Custom[];
  const emails = (emailRows ?? []) as Email[];
  const byKind = new Map(((rows ?? []) as Row[]).map((r) => [r.kind, r]));
  const statsOf = (id: string) => summarizeRuns(((stats ?? []) as Stat[]).filter((s) => s.automation_id === id));
  const all = summarizeRuns((stats ?? []) as Stat[]);
  const liveCustoms = customs.filter((c) => !c.archived_at), liveEmails = emails.filter((m) => !m.archived_at);
  const archived = { customs: customs.filter((c) => c.archived_at), emails: emails.filter((m) => m.archived_at) };
  const archivedCount = archived.customs.length + archived.emails.length;
  const on = BOARD_ORDER.filter((k) => byKind.get(k)?.active).length + liveCustoms.filter((c) => c.active).length + liveEmails.filter((m) => m.active).length;
  let n = 0;
  const numbered = new Map<string, number>(BOARD_ORDER.map((k) => [k, ++n]));
  const base = `/c/${slug}/maquinas`;
  const layers = BOARD_LAYERS.filter((l) => (filter === "jornada" ? l.key !== "email_marketing" : filter === "email" ? l.key === "email_marketing" : true));
  const names = new Map<string, string>([
    ...((rows ?? []) as Row[]).map((r) => [r.id, AUTOMATION_INFO[r.kind]?.name ?? r.kind] as [string, string]),
    ...customs.map((c) => [c.id, c.name] as [string, string]), ...emails.map((m) => [m.id, m.name] as [string, string]),
  ]);
  const hrefOf = new Map<string, string>([...customs.map((c) => [c.id, `${base}/${c.id}`] as [string, string]), ...emails.map((m) => [m.id, `${base}/email-marketing/${m.id}`] as [string, string]), ...((rows ?? []) as Row[]).map((r) => [r.id, `${base}/${r.id}`] as [string, string])]);

  const statsGrid = (id: string) => {
    const s = statsOf(id);
    return (
      <span className="mt-1 grid grid-cols-3 gap-1 border-t border-line pt-1.5 text-center text-[11px]">
        <span><b className="block text-sm">{s.sent}</b>enviadas</span>
        <span><b className="block text-sm">{s.skipped}</b>puladas</span>
        <span><b className={`block text-sm ${s.failed ? "text-bad" : ""}`}>{s.failed}</b>falhas</span>
      </span>
    );
  };
  const state = (active: boolean, archivedAt: string | null) => (
    <span className={`flex items-center gap-1 text-xs ${active ? "text-ok" : "text-muted"}`}>
      <span className={`size-1.5 rounded-full ${active ? "bg-ok animate-pulse" : "bg-muted"}`} />{archivedAt ? "arquivada" : active ? "ligada" : "desligada"}
    </span>
  );
  const customCard = (c: Custom) => (
    <Link key={c.id} href={`${base}/${c.id}`} className={`flex flex-col gap-1.5 rounded-xl border bg-surface p-3 text-sm shadow-sm hover:border-accent ${c.active ? "border-accent/40" : "border-line"}`}>
      <span className="flex items-center justify-between">
        <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">criada por você</span>
        {state(c.active, c.archived_at)}
      </span>
      <span className="font-medium">{c.name}</span>
      <span className="text-xs text-muted">{isMachineTrigger(c.trigger_event) ? MACHINE_TRIGGERS[c.trigger_event].label : c.trigger_event}</span>
      <span className="flex flex-wrap items-center gap-2 text-xs text-muted">{c.channels.map((k) => <ChannelBadge key={k} kind={k} />)}</span>
      {statsGrid(c.id)}
    </Link>
  );
  const emailCard = (m: Email) => (
    <Link key={m.id} href={`${base}/email-marketing/${m.id}`} className={`flex flex-col gap-1.5 rounded-xl border bg-surface p-3 text-sm shadow-sm hover:border-[#e0912f] ${m.active ? "border-[#e0912f]/50" : "border-line"}`}>
      <span className="flex items-center justify-between">
        <span className="rounded-full bg-[#e0912f]/15 px-2 py-0.5 text-[11px] font-medium text-[#9a5b0f]">para um público</span>
        {state(m.active, m.archived_at)}
      </span>
      <span className="font-medium">{m.name}</span>
      <span className="text-xs text-muted">Público: {isMarketingFilters(m.audience) ? describeFilters(m.audience) : "—"}</span>
      <span className="text-xs text-muted">{isSchedule(m.schedule) ? scheduleLabel(m.schedule, client.timezone) : ""}</span>
      <span className="flex flex-wrap items-center gap-2 text-xs text-muted"><ChannelBadge kind="email" /></span>
      {statsGrid(m.id)}
    </Link>
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Máquinas" subtitle="Rotinas que a Naya executa sozinha: quando algo acontece ou para um público que você escolhe."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href={`/c/${slug}/configuracoes/email`} className={ghostButtonClass}>Templates e remetente</Link>
            <Link href={`${base}/nova`} className={buttonClass}>Nova máquina</Link>
          </div>
        } />
      <Notice message={typeof aviso === "string" ? aviso : undefined} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Ligadas", `${on}`, `de ${BOARD_ORDER.length + liveCustoms.length + liveEmails.length} máquinas`],
          ["Enviadas (30 dias)", `${all.sent}`, "mensagens"],
          ["Puladas (30 dias)", `${all.skipped}`, "regras como descadastro e limite de frequência"],
          ["Com falha (30 dias)", `${all.failed}`, all.failed ? "veja o motivo em cada máquina" : "nenhuma"],
        ].map(([label, value, note]) => (
          <div key={label} className="rounded-xl border border-line bg-surface p-4">
            <span className="text-sm text-muted">{label}</span>
            <div className="font-display text-2xl font-bold tabular-nums">{value}</div>
            <span className="text-xs text-muted">{note}</span>
          </div>
        ))}
      </section>

      <nav aria-label="Filtrar máquinas" className="flex flex-wrap gap-2 text-sm">
        {FILTERS.map((f) => (
          <Link key={f.key} href={f.key === "todas" ? base : `${base}?filtro=${f.key}`} aria-current={filter === f.key ? "page" : undefined}
            className={`rounded-full border px-3 py-1.5 ${filter === f.key ? "border-accent bg-accent-soft font-semibold text-accent-ink" : "border-line text-side-text hover:bg-side-hover hover:text-ink"}`}>
            {f.label}{f.key === "arquivadas" && archivedCount > 0 ? ` (${archivedCount})` : ""}
          </Link>
        ))}
      </nav>

      {filter === "arquivadas" ? (
        archivedCount === 0 ? <Card><p className="text-sm text-muted">Nenhuma máquina arquivada.</p></Card> : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {archived.customs.map(customCard)}
            {archived.emails.map(emailCard)}
          </div>
        )
      ) : (
        <div className={`grid grid-cols-1 gap-3 md:grid-cols-2 ${COLS[layers.length] ?? "xl:grid-cols-3"}`}>
          {layers.map((layer) => {
            const isEmail = layer.key === "email_marketing";
            return (
              <section key={layer.key} className={`flex flex-col gap-2 rounded-2xl p-3 ${isEmail ? "bg-[#e0912f]/10" : "bg-ground/70"}`}>
                <header className="px-1">
                  <span className={`flex items-center gap-1.5 font-mono text-xs ${isEmail ? "text-[#9a5b0f]" : "text-accent"}`}>{layer.n}{isEmail && <MailIcon size={13} />}</span>
                  <h2 className="font-display text-lg font-bold">{layer.title}</h2>
                  <p className="text-xs text-muted">{layer.text}</p>
                </header>
                {BOARD_ORDER.filter((k) => AUTOMATION_INFO[k].layer === layer.key).map((kind) => {
                  const info = AUTOMATION_INFO[kind];
                  const a = byKind.get(kind);
                  if (!a) return (
                    <div key={kind} className="rounded-xl border border-dashed border-line p-3 text-sm">
                      <div className="font-medium">{info.name}</div>
                      <div className="text-xs text-muted">Ainda não criada para esta empresa.</div>
                    </div>
                  );
                  const s = statsOf(a.id);
                  const always = kind === "falta_deteccao";
                  return (
                    <Link key={kind} href={`${base}/${a.id}`} className={`flex flex-col gap-1.5 rounded-xl border bg-surface p-3 text-sm shadow-sm hover:border-accent ${a.active ? "border-accent/40" : "border-line"}`}>
                      <span className="flex items-center justify-between">
                        <span className="grid size-6 place-items-center rounded-full bg-accent text-xs font-bold text-white">{numbered.get(kind)}</span>
                        <span className={`flex items-center gap-1 text-xs ${a.active ? "text-ok" : "text-muted"}`}>
                          <span className={`size-1.5 rounded-full ${a.active ? "bg-ok animate-pulse" : "bg-muted"}`} />{always ? "sempre ligada" : a.active ? "ligada" : "desligada"}
                        </span>
                      </span>
                      <span className="font-medium">{info.name}</span>
                      <span className="text-xs text-muted">{info.trigger}</span>
                      <span className="text-xs text-muted">{info.timing}</span>
                      <span className="text-xs text-muted">Canal: {info.channel.charAt(0).toLowerCase() + info.channel.slice(1)}</span>
                      {kind === "nps" && <span className="text-xs text-muted">Envia: {a.survey_id ? "pesquisa escolhida" : "NPS Padrão"}</span>}
                      <span className="mt-1 grid grid-cols-3 gap-1 border-t border-line pt-1.5 text-center text-[11px]">
                        {always
                          ? <span className="col-span-3"><b className="block text-sm">{s.done}</b>faltas corrigidas (30 dias)</span>
                          : <>
                            <span><b className="block text-sm">{s.sent}</b>enviadas</span>
                            <span><b className="block text-sm">{s.skipped}</b>puladas</span>
                            <span><b className={`block text-sm ${s.failed ? "text-bad" : ""}`}>{s.failed}</b>falhas</span>
                          </>}
                      </span>
                    </Link>
                  );
                })}
                {liveCustoms.filter((c) => c.layer === layer.key).map(customCard)}
                {isEmail && liveEmails.map(emailCard)}
                {COMING_SOON.filter((c) => c.layer === layer.key).map((c) => (
                  <div key={c.name} className="flex flex-col gap-1 rounded-xl border border-dashed border-line p-3 text-sm">
                    <span className="text-xs text-muted">em breve</span>
                    <span className="font-medium">{c.name}</span>
                    <span className="text-xs text-muted">{c.text}</span>
                  </div>
                ))}
                {isEmail && EMAIL_MACHINE_MODELS.map((m) => (
                  <Link key={m.key} href={`${base}/email-marketing/nova?modelo=${m.key}`} className="flex flex-col gap-1 rounded-xl border border-dashed border-[#e0912f]/60 p-3 text-sm hover:bg-surface">
                    <span className="text-xs text-muted">modelo</span>
                    <span className="font-medium">{m.name}</span>
                    <span className="text-xs text-muted">{m.text}</span>
                    <span className="mt-1 text-xs font-medium text-[#9a5b0f]">Começar por este modelo →</span>
                  </Link>
                ))}
              </section>
            );
          })}
        </div>
      )}

      <Card title="Histórico recente" note="os últimos envios de todas as máquinas, com o motivo de cada um">
        {((runRows ?? []) as unknown as Run[]).length === 0 ? <p className="text-sm text-muted">Nenhum envio ainda.</p> : (
          <ul className="divide-y divide-line text-sm">
            {((runRows ?? []) as unknown as Run[]).map((r) => {
              const st = RUN_LABEL[r.status] ?? { label: r.status, tone: "muted" as const };
              const href = hrefOf.get(r.automation_id);
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <Pill tone={st.tone}>{st.label}</Pill>
                  {href ? <Link href={href} className="font-medium hover:underline">{names.get(r.automation_id) ?? "Máquina"}</Link> : <span className="font-medium">{names.get(r.automation_id) ?? "Máquina"}</span>}
                  {r.channel && <ChannelBadge kind={r.channel} />}
                  <span className="text-xs text-muted">{r.contacts?.name ?? "Contato"} · {r.sent_at ? `enviada ${when(r.sent_at)}` : `prevista ${when(r.due_at)}`}</span>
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
