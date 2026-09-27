import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteMemory } from "../../actions";
import { Card, ChannelBadge, Empty, Kpi, PageHeader, Pill } from "@/components/ui";
import { APPOINTMENT_STATUS, CONVERSATION_STATUS } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatBRL, formatDay, formatInt, formatTime } from "@/lib/format";
import { contactSummary } from "@/lib/metrics";
import { createClient } from "@/lib/supabase/server";

const phoneBR = (p: string) => (p.length === 13 ? `(${p.slice(2, 4)}) ${p.slice(4, 9)}-${p.slice(9)}` : `(${p.slice(2, 4)}) ${p.slice(4, 8)}-${p.slice(8)}`);

export default async function Cliente({ params }: PageProps<"/c/[slug]/clientes/[id]">) {
  const { slug, id } = await params;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const { data: c } = await supabase.from("contacts").select("id, name, phone, email, source, tags, consent_at, opted_out_at, created_at, ads:ads!contacts_ad_id_fkey(name)").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!c) notFound();
  const [s, perms, { data: ids }, { data: appts }, { data: convs }, { data: memory }, { data: nps }] = await Promise.all([
    contactSummary(id), myPerms(client.id),
    supabase.from("contact_identities").select("channel_kind, external_id").eq("contact_id", id),
    supabase.from("appointments").select("id, starts_at, status, offerings:offerings!appointments_offering_id_fkey(name), professionals:professionals!appointments_professional_id_fkey(name)").eq("contact_id", id).order("starts_at", { ascending: false }).limit(20),
    supabase.from("conversations").select("id, status, last_message_at, channels:channels!conversations_channel_id_fkey(kind)").eq("contact_id", id).order("last_message_at", { ascending: false }),
    supabase.from("contact_memory").select("id, fact, created_at").eq("contact_id", id).order("created_at", { ascending: false }),
    supabase.from("nps_responses").select("score, comment, created_at").eq("contact_id", id).order("created_at", { ascending: false }).limit(5),
  ]);
  const ad = (c.ads as unknown as { name: string | null } | null)?.name;
  const canEdit = hasPerm(perms, "clientes");

  return (
    <>
      <Link href={`/c/${slug}/clientes`} className="mb-2 inline-block text-sm text-accent">← Clientes</Link>
      <PageHeader
        eyebrow={client.name}
        title={c.name ?? "Sem nome"}
        subtitle={<span className="flex flex-wrap items-center gap-3">{(ids ?? []).map((i) => <ChannelBadge key={i.channel_kind} kind={i.channel_kind} />)}{c.phone && <span>{phoneBR(c.phone)}</span>}{c.email && <span>{c.email}</span>}</span>}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Já gastou" value={formatBRL(s.revenue)} hint={`${formatInt(s.sales)} compras`} />
        <Kpi label="Visitas" value={formatInt(s.visits)} hint={`${formatInt(s.no_shows)} faltas`} />
        <Kpi label="Próximo horário" value={s.next_appointment ? formatDay(s.next_appointment) : "—"} hint={s.next_appointment ? formatTime(s.next_appointment) : undefined} />
        <Kpi label="Última nota" value={s.last_nps === null ? "—" : String(s.last_nps)} hint={s.last_visit ? `última visita ${formatDay(s.last_visit)}` : undefined} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="O que a Naya lembra">
          <p className="mb-3 text-xs text-muted">Preferências e histórico tirados das conversas. Nunca dados de saúde. Apague quando o cliente pedir.</p>
          {memory?.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {memory.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>{m.fact}</span>
                  {canEdit && <form action={deleteMemory.bind(null, slug, id, m.id)}><button className="text-xs text-bad hover:underline">Apagar</button></form>}
                </li>
              ))}
            </ul>
          ) : <Empty>Nada guardado ainda.</Empty>}
        </Card>

        <Card title="Conversas">
          <ul className="flex flex-col divide-y divide-line">
            {(convs ?? []).map((v) => (
              <li key={v.id} className="py-2">
                <Link href={`/c/${slug}/conversas?c=${v.id}`} className="flex items-center justify-between gap-3 text-sm hover:text-accent">
                  <ChannelBadge kind={(v.channels as unknown as { kind: string } | null)?.kind ?? ""} />
                  <span className="text-muted">{CONVERSATION_STATUS[v.status]} · {formatDay(v.last_message_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Agendamentos">
          {appts?.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {appts.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>{formatDay(a.starts_at)} {formatTime(a.starts_at)} · {(a.offerings as unknown as { name: string } | null)?.name ?? "Atendimento"} · {(a.professionals as unknown as { name: string } | null)?.name ?? ""}</span>
                  <Pill tone={a.status === "compareceu" ? "ok" : a.status === "faltou" ? "bad" : a.status === "cancelado" ? "muted" : "brand"}>{APPOINTMENT_STATUS[a.status]}</Pill>
                </li>
              ))}
            </ul>
          ) : <Empty>Nenhum agendamento.</Empty>}
        </Card>

        <Card title="Cadastro">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Chegou em</dt><dd>{formatDay(c.created_at)}</dd>
            <dt className="text-muted">Origem</dt><dd>{c.source}{ad ? ` · ${ad}` : ""}</dd>
            <dt className="text-muted">Aceitou contato</dt><dd>{c.consent_at ? `Sim, em ${formatDay(c.consent_at)}` : "Não"}</dd>
            <dt className="text-muted">Mensagens automáticas</dt><dd>{c.opted_out_at ? "Pediu para não receber" : "Recebe"}</dd>
            {nps?.[0]?.comment && <><dt className="text-muted">Comentário</dt><dd>“{nps[0].comment}”</dd></>}
          </dl>
        </Card>
      </div>
    </>
  );
}
