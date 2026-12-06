import { ExportButton } from "@/components/export-button";
import Link from "next/link";
import { CopyButton } from "@/components/copy-button";
import { NpsBadge } from "@/components/nps-badge";
import { AgendaReadinessCard } from "@/components/agenda-readiness";
import { ContactSearchField } from "@/components/contact-search-field";
import { SlotPicker } from "@/components/slot-picker";
import { BellIcon, buttonClass, Card, ChatIcon, EyeIcon, Field, ghostButtonClass, inputClass, Notice, PageHeader, NoAccess } from "@/components/ui";
import { agendaReadiness } from "@/lib/agenda-ui";
import { loadReadinessInput, scheduleOf } from "@/lib/agenda-readiness";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { isModuleBlocked } from "@/lib/module-access";
import { getModuleAccess } from "@/lib/module-access-data";
import { listPendingActions } from "@/lib/pending-actions";
import { createClient } from "@/lib/supabase/server";
import { changeAppointment, confirmPendingAction, createAppointment, rejectPendingAction } from "../actions";

const TZ = "America/Sao_Paulo";
const STATUS: Record<string, { label: string; className: string }> = {
  pendente: { label: "Aguardando aprovação", className: "bg-warn-soft text-warn" },
  marcado: { label: "Marcado", className: "bg-accent-soft text-accent-ink" },
  confirmado: { label: "Confirmado", className: "bg-ok-soft text-ok" },
  compareceu: { label: "Compareceu", className: "bg-ok-soft text-ok" },
  faltou: { label: "Faltou", className: "bg-bad-soft text-bad" },
  cancelado: { label: "Desmarcado", className: "bg-ground text-muted line-through" },
};
const ACTION: Record<string, string> = {
  criado: "Marcado", aprovado: "Aprovado", confirmado: "Confirmado", remarcado: "Remarcado", cancelado: "Desmarcado",
  compareceu: "Presença registrada", faltou: "Falta registrada", alterado: "Alterado",
};
const WHO: Record<string, string> = { ia: "IA", equipe: "equipe", contato: "o próprio cliente", sistema: "sistema" };
const SOURCE: Record<string, string> = { ia: "IA", equipe: "equipe", online: "agendamento online", importado: "importado" };

const isoDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const time = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
const dayLabel = (iso: string) =>
  new Date(`${iso}T12:00:00-03:00`).toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", timeZone: TZ });
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: TZ });
const addDays = (day: string, n: number) => isoDay(new Date(new Date(`${day}T12:00:00-03:00`).getTime() + n * 86400000));

type Row = {
  id: string; starts_at: string; ends_at: string; status: string; price: number | null; notes: string | null;
  source: string; created_by_name: string | null; cancel_reason: string | null;
  contact_id: string | null; professional_id: string | null;
  contacts: { name: string | null; phone: string | null } | null; professionals: { name: string } | null;
  offerings: { name: string; price: number | null } | null;
  appointment_history: { id: number; action: string; actor_type: string; actor_name: string | null; detail: string | null; at: string }[];
  nps?: number | null;
};

export default async function AgendaPage({ params, searchParams }: PageProps<"/c/[slug]/agenda">) {
  const { slug } = await params;
  const sp = await searchParams;
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const client = await getClientBySlug(slug);
  if (isModuleBlocked(await getModuleAccess(client.id), "agenda")) return <NoAccess area="Agenda" moduleOff />;
  const perms = await myPerms(client.id);
  const canChat = hasPerm(perms, "conversas"); // F57: "Entrar em contato" só para quem abre Conversas
  if (!hasPerm(perms, "agenda")) return <NoAccess area="Agenda" />;
  const canExport = hasPerm(perms, "exportar_dados");
  const stays = false; // hospedagem (reserva por datas): o pacote de pousadas foi descartado em 03/12/2026 (Naya só para academias); este ramo pode sair numa limpeza da agenda
  const supabase = await createClient();

  // Visualização: a escolhida no botão, ou a padrão das Configurações.
  const VIEWS = ["dia", "semana", "grade", "mes", "profissionais"] as const;
  type View = (typeof VIEWS)[number];
  const { data: settings } = await supabase.from("client_settings").select("agenda_view").eq("client_id", client.id).maybeSingle();
  const view: View = (VIEWS as readonly string[]).includes(get("visao") ?? "") ? (get("visao") as View) : ((settings?.agenda_view as View) ?? "semana");
  const anchor = get("dia") ?? isoDay(new Date());
  const monthStart = `${anchor.slice(0, 7)}-01`;
  const nextMonth = (() => {
    const [y, m] = monthStart.split("-").map(Number);
    return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  })();
  const prevMonth = (() => {
    const [y, m] = monthStart.split("-").map(Number);
    return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
  })();
  const span = view === "dia" || view === "profissionais" ? 1 : 7;
  const start = view === "mes" ? monthStart : anchor;
  const end = view === "mes" ? nextMonth : addDays(anchor, span);
  const resourceFilter = get("profissional");

  let query = supabase
    .from("appointments")
    .select("id, starts_at, ends_at, status, price, notes, source, created_by_name, cancel_reason, contact_id, professional_id, contacts:contacts!appointments_contact_id_fkey(name, phone), professionals:professionals!appointments_professional_id_fkey(name), offerings:offerings!appointments_offering_id_fkey(name, price), appointment_history:appointment_history!appointment_history_appointment_id_fkey(id, action, actor_type, actor_name, detail, at)")
    .eq("client_id", client.id)
    .lt("starts_at", new Date(`${end}T00:00:00-03:00`).toISOString())
    .gt("ends_at", new Date(`${start}T00:00:00-03:00`).toISOString())
    .order("starts_at");
  if (resourceFilter) query = query.eq("professional_id", resourceFilter);

  const freeFrom = get("livre_de");
  const freeTo = get("livre_ate");
  const [{ data }, resources, offerings, contacts, free, holds, readinessInput] = await Promise.all([
    query,
    supabase.from("professionals").select("id, name").eq("client_id", client.id).eq("active", true).order("name"),
    supabase.from("offerings").select("id, name, duration_min, price").eq("client_id", client.id).eq("active", true).eq("bookable", true).order("sort").order("name"),
    supabase.from("contacts").select("id, name, phone").eq("client_id", client.id).is("merged_into", null).not("name", "is", null).order("name").limit(500),
    freeFrom && freeTo
      ? supabase.rpc("free_professionals", {
          target: client.id,
          period_start: new Date(stays ? `${freeFrom}T14:00:00-03:00` : `${freeFrom}:00-03:00`).toISOString(),
          period_end: new Date(stays ? `${freeTo}T12:00:00-03:00` : `${freeTo}:00-03:00`).toISOString(),
        })
      : Promise.resolve({ data: null }),
    supabase.from("booking_holds").select("starts_at, professionals:professionals!booking_holds_professional_id_fkey(name)").eq("client_id", client.id).gt("expires_at", new Date().toISOString()).order("starts_at"),
    loadReadinessInput(supabase, client.id),
  ]);
  const readiness = agendaReadiness(readinessInput);
  const holdRows = (holds.data ?? []) as unknown as { starts_at: string; professionals: { name: string } | null }[];
  // Pedidos esperando aprovação, de qualquer dia (não só o período aberto na tela): quem marcou e o horário pedido.
  const { data: pendingData } = await supabase.from("appointments")
    .select("id, starts_at, contacts:contacts!appointments_contact_id_fkey(name, phone), professionals:professionals!appointments_professional_id_fkey(name), offerings:offerings!appointments_offering_id_fkey(name), source")
    .eq("client_id", client.id).eq("status", "pendente").order("starts_at");
  const pendingRows = (pendingData ?? []) as unknown as {
    id: string; starts_at: string; contacts: { name: string | null; phone: string | null } | null; professionals: { name: string } | null; offerings: { name: string } | null; source: string;
  }[];
  // Pedidos que a IA fez pelo MCP e ainda não foram confirmados por ninguém (achado de segurança IA-01:
  // a IA nunca agenda/desmarca sozinha — só propõe, e o pedido fica aqui até uma pessoa decidir).
  const aiPending = await listPendingActions(supabase, client.id);
  const rawRows = (data ?? []) as unknown as Row[];
  // Última nota de NPS de cada contato da agenda.
  const contactIds = [...new Set(rawRows.map((r) => r.contact_id).filter(Boolean))] as string[];
  const { data: npsRows } = contactIds.length
    ? await supabase.from("nps_responses").select("contact_id, score, created_at").in("contact_id", contactIds).order("created_at", { ascending: false })
    : { data: [] };
  const npsByContact = new Map<string, number>();
  for (const n of npsRows ?? []) if (!npsByContact.has(n.contact_id as string)) npsByContact.set(n.contact_id as string, n.score as number);
  // Conversa mais recente de cada contato: para "Entrar em contato" abrir direto em Conversas, tudo centralizado (nunca o WhatsApp por fora).
  const { data: convRows } = contactIds.length
    ? await supabase.from("conversations").select("id, contact_id").eq("client_id", client.id).in("contact_id", contactIds).order("last_message_at", { ascending: false })
    : { data: [] };
  const convByContact = new Map<string, string>();
  for (const c of convRows ?? []) if (!convByContact.has(c.contact_id as string)) convByContact.set(c.contact_id as string, c.id as string);
  const rows = rawRows.map((r) => ({ ...r, nps: r.contact_id ? npsByContact.get(r.contact_id) ?? null : null }));

  // Agrupa por dia (uma reserva de hospedagem aparece no dia do check-in).
  const days = Array.from({ length: view === "mes" ? 0 : span }, (_, i) => addDays(start, i));
  const byDay = new Map(days.map((d) => [d, rows.filter((r) => isoDay(new Date(r.starts_at)) === d || (d === start && r.starts_at < new Date(`${start}T00:00:00-03:00`).toISOString()))]));
  const base = `/c/${slug}/agenda`;
  const nav = (dia: string, v: View = view, profissional = resourceFilter) =>
    `${base}?${new URLSearchParams({ dia, visao: v, ...(profissional ? { profissional } : {}) })}`;
  const back = `agenda?${new URLSearchParams({ dia: anchor, visao: view, ...(resourceFilter ? { profissional: resourceFilter } : {}) })}`;
  const prev = view === "mes" ? prevMonth : addDays(anchor, -span);
  const next = view === "mes" ? nextMonth : addDays(anchor, span);
  const periodLabel =
    view === "mes"
      ? new Date(`${monthStart}T12:00:00-03:00`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: TZ })
      : span === 1 ? dayLabel(anchor) : `${shortDate(`${start}T12:00:00-03:00`)} a ${shortDate(`${addDays(start, 6)}T12:00:00-03:00`)}`;
  const hidden = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="back" value={back} />
    </>
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={`${client.name} · ${stays ? "reservas" : "agenda"}`} title={stays ? "Reservas" : "Agenda"}>
        <div className="flex flex-wrap gap-2">
          <Link href={nav(prev)} className={ghostButtonClass} aria-label="Período anterior">‹</Link>
          <Link href={nav(isoDay(new Date()))} className={ghostButtonClass}>Hoje</Link>
          {canExport && <ExportButton href={`/c/${slug}/exportar?tipo=agendamentos&dias=90`} label="Exportar dados" />}
          <Link href={nav(next)} className={ghostButtonClass} aria-label="Próximo período">›</Link>
          <a href="#novo-agendamento" className={buttonClass}>Novo agendamento</a>
          <CopyButton text={`${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/agendar/${slug}`} label="Copiar link da agenda" className={ghostButtonClass} />
        </div>
      </PageHeader>
      <Notice message={sp.aviso} />
      <AgendaReadinessCard slug={slug} readiness={readiness} />
      {readiness.ready && rows.length === 0 && (view === "dia" || view === "semana") && (
        <p className="rounded-lg border border-dashed border-line px-4 py-3 text-sm text-muted">
          Nenhum agendamento neste período. Para marcar, use <strong className="font-medium text-ink">Novo agendamento</strong>{readiness.online.enabled ? " ao lado ou compartilhe o link da agenda com seus clientes" : " ao lado"}.
        </p>
      )}
      {aiPending.length > 0 && (
        <div className="rounded-lg bg-warn-soft px-4 py-2 text-sm text-warn">
          <p className="flex items-center gap-1.5 font-medium"><BellIcon /> {aiPending.length === 1 ? "1 pedido da IA está" : `${aiPending.length} pedidos da IA estão`} esperando confirmação (feitos pelo conector MCP — a IA nunca agenda ou desmarca sozinha).</p>
          <ul className="mt-1.5 flex flex-col gap-1.5">
            {aiPending.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/60 px-2.5 py-1.5 text-xs">
                <span>{p.label}{p.requested_by_name ? ` · pedido por ${p.requested_by_name}` : ""}</span>
                <span className="flex gap-1.5">
                  <form action={confirmPendingAction}>
                    {hidden}<input type="hidden" name="id" value={p.id} />
                    <button className="rounded-md border border-line bg-white px-2 py-1 text-ok hover:bg-ok-soft">Confirmar</button>
                  </form>
                  <form action={rejectPendingAction}>
                    {hidden}<input type="hidden" name="id" value={p.id} />
                    <button className="rounded-md border border-line bg-white px-2 py-1 text-bad hover:bg-bad-soft">Recusar</button>
                  </form>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {pendingRows.length > 0 && (
        <div className="rounded-lg bg-warn-soft px-4 py-2 text-sm text-warn">
          <p className="flex items-center gap-1.5 font-medium"><BellIcon /> {pendingRows.length === 1 ? "1 agendamento está" : `${pendingRows.length} agendamentos estão`} esperando aprovação (pedidos pelo site ou pela Naya).</p>
          <ul className="mt-1.5 flex flex-col gap-1.5">
            {pendingRows.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/60 px-2.5 py-1.5 text-xs">
                <span>
                  <strong>{p.contacts?.name ?? "Sem nome"}</strong>{p.contacts?.phone ? ` · ${p.contacts.phone.length === 13 ? `(${p.contacts.phone.slice(2, 4)}) ${p.contacts.phone.slice(4, 9)}-${p.contacts.phone.slice(9)}` : p.contacts.phone}` : ""}
                  {" — "}{p.offerings?.name ?? "Horário"}{p.professionals?.name ? ` com ${p.professionals.name}` : ""}, {shortDate(p.starts_at)} às {time(p.starts_at)}
                </span>
                <span className="flex gap-1.5">
                  <form action={changeAppointment}>
                    {hidden}<input type="hidden" name="id" value={p.id} /><input type="hidden" name="status" value="marcado" />
                    <button className="rounded-md border border-line bg-white px-2 py-1 text-ok hover:bg-ok-soft">Aprovar</button>
                  </form>
                  <form action={changeAppointment}>
                    {hidden}<input type="hidden" name="id" value={p.id} /><input type="hidden" name="status" value="cancelado" /><input type="hidden" name="reason" value="Não aprovado pela equipe" />
                    <button className="rounded-md border border-line bg-white px-2 py-1 text-bad hover:bg-bad-soft">Recusar</button>
                  </form>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {holdRows.length > 0 && (
        <div className="rounded-lg bg-warn-soft px-4 py-2 text-sm text-warn">
          <p className="flex items-start gap-1.5"><span className="mt-0.5 shrink-0"><EyeIcon /></span> {holdRows.length === 1 ? "1 pessoa está" : `${holdRows.length} pessoas estão`} reservando horário agora pela página de agendamento online. Esses horários ficam guardados por até 5 minutos; o nome só chega quando a pessoa confirma no fim.</p>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs opacity-90">
            {holdRows.map((h, i) => <li key={i}>{shortDate(h.starts_at)} às {time(h.starts_at)}{h.professionals?.name ? ` · ${h.professionals.name}` : ""}</li>)}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav aria-label="Visualização" className="inline-flex overflow-hidden rounded-lg border border-line bg-surface text-sm">
          {([["dia", "Dia"], ["semana", "Semana"], ["grade", "Grade"], ["mes", "Mês"], ["profissionais", "Profissionais"]] as [View, string][]).map(([v, label]) => (
            <Link key={v} href={nav(anchor, v)} aria-current={view === v ? "page" : undefined} className={`px-3 py-1.5 ${view === v ? "bg-ink text-white" : "hover:bg-ground"}`}>
              {label}
            </Link>
          ))}
        </nav>
        <span className="text-sm font-medium capitalize">{periodLabel}</span>
      </div>

      <nav aria-label="Filtrar" className="flex flex-wrap gap-2 text-sm">
        <Link href={nav(anchor, view, undefined)} className={`rounded-full px-3 py-1 ${!resourceFilter ? "bg-ink text-white" : "border border-line bg-surface"}`}>
          Todos
        </Link>
        {(resources.data ?? []).map((r) => (
          <Link key={r.id} href={nav(anchor, view, r.id)} className={`rounded-full px-3 py-1 ${resourceFilter === r.id ? "bg-ink text-white" : "border border-line bg-surface"}`}>
            {r.name}
          </Link>
        ))}
      </nav>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
        <div className="flex min-w-0 flex-col gap-4">
          {view === "grade" && <WeekGrid days={Array.from({ length: 7 }, (_, i) => addDays(start, i))} rows={rows} stays={stays} nav={nav} />}
          {view === "mes" && <MonthGrid monthStart={monthStart} rows={rows} nav={nav} />}
          {view === "profissionais" && <ByResource day={anchor} rows={rows} resources={resources.data ?? []} stays={stays} />}
          {(view === "dia" || view === "semana") && days.map((d) => {
            const items = byDay.get(d) ?? [];
            return (
              <section key={d} className="flex flex-col gap-2">
                <h2 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold capitalize">
                  <span>{dayLabel(d)} {d === isoDay(new Date()) && <span className="ml-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent-ink normal-case">hoje</span>}</span>
                  <Link href={`${nav(d, "dia")}#novo-agendamento`} className="text-xs font-normal normal-case text-accent hover:underline">Ver horários livres</Link>
                </h2>
                {items.length === 0 && <p className="rounded-lg border border-dashed border-line px-4 py-3 text-sm text-muted">Nada marcado.</p>}
                {items.map((a) => {
                  const last = [...a.appointment_history].sort((x, y) => y.at.localeCompare(x.at))[0];
                  return (
                    <article key={a.id} className="rounded-xl border border-line bg-surface p-4 flex flex-col gap-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-col">
                          <span className="font-mono text-sm">
                            {stays ? `${shortDate(a.starts_at)} → ${shortDate(a.ends_at)}` : `${time(a.starts_at)}–${time(a.ends_at)}`}
                          </span>
                          <span className="flex flex-wrap items-center gap-1.5">
                            {a.contact_id ? (
                              <details className="group">
                                <summary className="inline cursor-pointer list-none"><strong className="group-hover:text-accent">{a.contacts?.name ?? "Sem contato"}</strong></summary>
                                <span className="mt-1 flex flex-wrap gap-2 text-xs">
                                  {canChat && convByContact.has(a.contact_id) && (
                                    <a href={`/c/${slug}/conversas?c=${convByContact.get(a.contact_id)}`} className="flex items-center gap-1 text-ok hover:underline"><ChatIcon size={12} /> Entrar em contato</a>
                                  )}
                                  <a href={`/c/${slug}/contatos/${a.contact_id}`} className="text-accent hover:underline">Abrir cadastro completo →</a>
                                </span>
                              </details>
                            ) : <strong>Sem contato</strong>}
                            <NpsBadge score={a.nps} />
                          </span>
                          <span className="text-sm text-muted">
                            {[a.professionals?.name, a.offerings?.name].filter(Boolean).join(" · ")}
                          </span>
                        </div>
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS[a.status]?.className}`}>{STATUS[a.status]?.label}</span>
                      </div>

                      <p className="text-xs text-muted">
                        Marcado por <strong className="font-medium text-ink">{a.created_by_name ?? "—"}</strong> ({SOURCE[a.source] ?? a.source})
                        {last && last.action !== "criado" && (
                          <>
                            {" · "}
                            {ACTION[last.action]} por <strong className="font-medium text-ink">{last.actor_name ?? "—"}</strong> ({WHO[last.actor_type]}) em {shortDate(last.at)} {time(last.at)}
                            {last.detail && `: ${last.detail}`}
                          </>
                        )}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {a.status === "pendente" && (
                          <>
                            <form action={changeAppointment}>
                              {hidden}<input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value="marcado" />
                              <button className="rounded-lg border border-line px-3 py-1.5 text-sm text-ok hover:bg-ok-soft">Aprovar</button>
                            </form>
                            <StatusButton id={a.id} status="cancelado" label="Recusar" hidden={hidden} reason="Não aprovado pela equipe" />
                          </>
                        )}
                        {a.status !== "cancelado" && a.status !== "pendente" && (
                          <>
                            {a.status === "marcado" && <StatusButton id={a.id} status="confirmado" label="Confirmar" hidden={hidden} />}
                            {!stays && ["marcado", "confirmado"].includes(a.status) && (
                              <>
                                <StatusButton id={a.id} status="compareceu" label="Compareceu" hidden={hidden} />
                                <StatusButton id={a.id} status="faltou" label="Faltou" hidden={hidden} />
                              </>
                            )}
                          </>
                        )}
                        <details className="w-full">
                          <summary className="cursor-pointer text-sm text-accent">Remarcar, desmarcar e histórico</summary>
                          <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-3">
                            <form action={changeAppointment} className="flex flex-wrap items-end gap-2">
                              {hidden}
                              <input type="hidden" name="id" value={a.id} />
                              <Field label="Nova data"><input type="date" name="new_day" required className={inputClass} /></Field>
                              {!stays && <Field label="Hora"><input type="time" name="new_time" required className={inputClass} /></Field>}
                              <button className={ghostButtonClass}>Remarcar</button>
                            </form>
                            {a.status !== "cancelado" && (
                              <form action={changeAppointment} className="flex flex-wrap items-end gap-2">
                                {hidden}
                                <input type="hidden" name="id" value={a.id} />
                                <input type="hidden" name="status" value="cancelado" />
                                <Field label="Motivo" className="flex-1"><input name="reason" placeholder="Ex.: pediu para desmarcar" className={inputClass} /></Field>
                                <button className="rounded-lg border border-line px-3 py-1.5 text-sm text-bad hover:bg-bad-soft">Desmarcar</button>
                              </form>
                            )}
                          </div>
                          <ol className="mt-3 flex flex-col gap-1 border-l-2 border-line pl-3 text-xs text-muted">
                            {[...a.appointment_history].sort((x, y) => x.at.localeCompare(y.at)).map((h) => (
                              <li key={h.id}>
                                {shortDate(h.at)} {time(h.at)} · {ACTION[h.action]} por <span className="text-ink">{h.actor_name ?? "—"}</span> ({WHO[h.actor_type]})
                                {h.detail && ` · ${h.detail}`}
                              </li>
                            ))}
                          </ol>
                        </details>
                      </div>
                    </article>
                  );
                })}
              </section>
            );
          })}
        </div>

        <aside className="flex flex-col gap-4 xl:sticky xl:top-4">
          <Card title="Quem está livre?">
            <form className="grid grid-cols-2 gap-2">
              <input type="hidden" name="dia" value={anchor} />
              <input type="hidden" name="visao" value={view} />
              <Field label={stays ? "Check-in" : "De"}>
                <input name="livre_de" type={stays ? "date" : "datetime-local"} defaultValue={freeFrom} required className={inputClass} />
              </Field>
              <Field label={stays ? "Check-out" : "Até"}>
                <input name="livre_ate" type={stays ? "date" : "datetime-local"} defaultValue={freeTo} required className={inputClass} />
              </Field>
              <button className={`${ghostButtonClass} col-span-2`}>Ver disponibilidade</button>
            </form>
            {free.data && (
              <ul className="flex flex-col gap-1 text-sm">
                {(free.data as { professional_id: string; name: string; role: string | null }[]).map((r) => (
                  <li key={r.professional_id} className="rounded-lg bg-ok-soft px-3 py-2 text-ok">
                    <strong>{r.name}</strong> {r.role && <span className="opacity-80">· {r.role}</span>}
                  </li>
                ))}
                {(free.data as unknown[]).length === 0 && <li className="rounded-lg bg-bad-soft px-3 py-2 text-bad">Nada livre neste período.</li>}
              </ul>
            )}
          </Card>

          <Card id="novo-agendamento" className="scroll-mt-4" title={stays ? "Nova reserva" : "Novo agendamento"}>
            <form action={createAppointment} className="grid grid-cols-2 gap-2.5">
              {hidden}
              <ContactSearchField contacts={contacts.data ?? []} truncated={(contacts.data ?? []).length >= 500} />
              {stays ? (
                <>
                  <Field label="Profissional" className="col-span-2">
                    <select name="professional_id" required className={inputClass}>
                      {(resources.data ?? []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                  </Field>
                  <Field label="Serviço" className="col-span-2">
                    <select name="offering_id" className={inputClass}>
                      <option value="">—</option>
                      {(offerings.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}{o.duration_min ? ` (${o.duration_min} min)` : ""}</option>)}
                    </select>
                  </Field>
                  <Field label="Check-in"><input type="date" name="check_in" required className={inputClass} /></Field>
                  <Field label="Check-out"><input type="date" name="check_out" required className={inputClass} /></Field>
                </>
              ) : (
                <>
                  <SlotPicker key={anchor} slug={slug} offerings={offerings.data ?? []} professionals={resources.data ?? []} defaultDay={anchor} schedule={scheduleOf(readinessInput) ?? undefined} />
                  <Field label="Duração (min, vazio = do serviço)"><input name="minutes" inputMode="numeric" className={inputClass} /></Field>
                </>
              )}
              <Field label="Observação" className="col-span-2"><input name="notes" className={inputClass} /></Field>
              <button className={`${buttonClass} col-span-2`}>{stays ? "Reservar" : "Agendar"}</button>
            </form>
          </Card>
        </aside>
      </div>
    </div>
  );
}

function StatusButton({ id, status, label, hidden, reason }: { id: string; status: string; label: string; hidden: React.ReactNode; reason?: string }) {
  return (
    <form action={changeAppointment}>
      {hidden}
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      {reason && <input type="hidden" name="reason" value={reason} />}
      <button className={ghostButtonClass}>{label}</button>
    </form>
  );
}

const STATUS_DOT: Record<string, string> = {
  marcado: "border-l-accent", confirmado: "border-l-ok", compareceu: "border-l-ok", faltou: "border-l-bad", cancelado: "border-l-line opacity-60 line-through",
};

function MiniCard({ a, stays }: { a: Row; stays: boolean }) {
  return (
    <div className={`rounded-md border border-line border-l-4 bg-surface px-2 py-1.5 text-xs ${STATUS_DOT[a.status]}`}>
      <div className="font-mono">{stays ? `${shortDate(a.starts_at)}→${shortDate(a.ends_at)}` : time(a.starts_at)}</div>
      <div className="flex items-center gap-1">
        <span className="truncate font-medium">{a.contacts?.name ?? "Sem contato"}</span>
        <NpsBadge score={a.nps} compact />
      </div>
      <div className="truncate text-muted">{a.professionals?.name}</div>
    </div>
  );
}

// Semana em colunas (uma por dia).
function WeekGrid({ days, rows, stays, nav }: { days: string[]; rows: Row[]; stays: boolean; nav: (dia: string, v?: "dia") => string }) {
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[840px] grid-cols-7 gap-2">
        {days.map((d) => (
          <section key={d} className="flex flex-col gap-1.5 rounded-xl border border-line bg-ground p-2">
            <Link href={nav(d, "dia")} className="text-xs font-semibold capitalize hover:underline">
              {new Date(`${d}T12:00:00-03:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: TZ })}
            </Link>
            {rows.filter((r) => isoDay(new Date(r.starts_at)) === d).map((a) => <MiniCard key={a.id} a={a} stays={stays} />)}
          </section>
        ))}
      </div>
    </div>
  );
}

// Mês em calendário; cada dia mostra quantos atendimentos tem e os primeiros nomes.
function MonthGrid({ monthStart, rows, nav }: { monthStart: string; rows: Row[]; nav: (dia: string, v?: "dia") => string }) {
  const first = new Date(`${monthStart}T12:00:00-03:00`);
  const offset = (first.getUTCDay() + 6) % 7; // semana começa na segunda
  const month = monthStart.slice(0, 7);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(monthStart, i - offset));
  const today = isoDay(new Date());
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[700px] grid-cols-7 gap-1.5">
        {["seg", "ter", "qua", "qui", "sex", "sáb", "dom"].map((w) => <div key={w} className="px-1 text-xs font-semibold uppercase text-muted">{w}</div>)}
        {cells.map((d) => {
          const items = rows.filter((r) => isoDay(new Date(r.starts_at)) === d && r.status !== "cancelado");
          const outside = d.slice(0, 7) !== month;
          return (
            <Link key={d} href={nav(d, "dia")} className={`flex min-h-24 flex-col gap-1 rounded-lg border p-1.5 text-xs hover:border-accent ${outside ? "border-transparent opacity-40" : "border-line bg-surface"} ${d === today ? "ring-2 ring-accent" : ""}`}>
              <span className="flex justify-between">
                <span className="font-semibold">{Number(d.slice(8))}</span>
                {items.length > 0 && <span className="rounded-full bg-accent-soft px-1.5 text-accent-ink">{items.length}</span>}
              </span>
              {items.slice(0, 3).map((a) => (
                <span key={a.id} className="truncate text-muted">{time(a.starts_at)} {a.contacts?.name?.split(" ")[0] ?? ""}</span>
              ))}
              {items.length > 3 && <span className="text-muted">+{items.length - 3}</span>}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

// O dia em colunas, uma por profissional.
function ByResource({ day, rows, resources, stays }: { day: string; rows: Row[]; resources: { id: string; name: string }[]; stays: boolean }) {
  return (
    <div className="overflow-x-auto">
      <div className="grid auto-cols-[minmax(200px,1fr)] grid-flow-col gap-2">
        {resources.map((r) => {
          const items = rows.filter((a) => a.professional_id === r.id && (isoDay(new Date(a.starts_at)) === day || stays));
          return (
            <section key={r.id} className="flex flex-col gap-1.5 rounded-xl border border-line bg-ground p-2">
              <h3 className="text-sm font-semibold">{r.name}</h3>
              {items.length === 0 && <span className="text-xs text-muted">Livre</span>}
              {items.map((a) => <MiniCard key={a.id} a={a} stays={stays} />)}
            </section>
          );
        })}
      </div>
    </div>
  );
}
