import Link from "next/link";
import { Bars, Card, ChannelBadge, Empty, Kpi, PageHeader, Pill } from "@/components/ui";
import { CHANNEL_COLOR, CHANNEL_LABEL, TALK_REASON } from "@/lib/channels";
import { getClientBySlug } from "@/lib/data";
import { formatBRL, formatInt, formatTime } from "@/lib/format";
import { adsReturn, change, panelCompare, talkToday, waitingReply } from "@/lib/metrics";
import { PERIODS, panelPeriod } from "@/lib/period";

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

export default async function Overview({ params, searchParams }: PageProps<"/c/[slug]">) {
  const { slug } = await params;
  const { periodo } = await searchParams;
  const client = await getClientBySlug(slug);
  const period = panelPeriod(typeof periodo === "string" ? periodo : undefined);
  const [{ current: s, previous: p }, ads, waiting, talk] = await Promise.all([
    panelCompare(client.id, period.from, period.to), adsReturn(client.id, period.from, period.to), waitingReply(client.id), talkToday(client.id),
  ]);
  const base = `/c/${slug}`;

  return (
    <>
      <PageHeader
        eyebrow={client.name}
        title="Visão geral"
        subtitle={`Comparando com ${period.compare}.`}
        actions={
          <div className="flex rounded-lg border border-line bg-surface p-1 text-sm">
            {PERIODS.map((x) => (
              <Link key={x.key} href={`${base}?periodo=${x.key}`} className={`rounded-md px-3 py-1.5 ${x.key === period.key ? "bg-accent text-white" : "text-muted hover:text-ink"}`}>
                {x.label}
              </Link>
            ))}
          </div>
        }
      />

      {waiting.length > 0 && (
        <Link href={`${base}/conversas?status=espera`} className="mb-6 flex items-center justify-between gap-3 rounded-2xl bg-accent px-5 py-4 text-white hover:opacity-95">
          <span className="font-medium">{waiting.length === 1 ? "1 pessoa espera" : `${waiting.length} pessoas esperam`} resposta da equipe</span>
          <span className="text-sm">Responder →</span>
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Conversas" value={formatInt(s.conversations)} delta={change(s.conversations, p.conversations)} />
        <Kpi label="Resolvidas só pela IA" value={pct(s.ai_only_rate)} hint={`${formatInt(s.ai_only)} de ${formatInt(s.conversations)}`} />
        <Kpi label="Agendamentos marcados" value={formatInt(s.booked)} delta={change(s.booked, p.booked)} />
        <Kpi label="Faturamento" value={formatBRL(s.revenue)} delta={change(s.revenue, p.revenue)} hint={`${formatInt(s.sales)} vendas`} />
        <Kpi label="Novos contatos" value={formatInt(s.new_contacts)} delta={change(s.new_contacts, p.new_contacts)} />
        <Kpi label="Comparecimento" value={pct(s.attendance_rate)} hint={`${formatInt(s.no_show)} faltas`} />
        <Kpi label="Ticket médio" value={s.ticket === null ? "—" : formatBRL(s.ticket)} delta={change(s.ticket, p.ticket)} />
        <Kpi label="NPS" value={s.nps === null ? "—" : String(s.nps)} hint={`${formatInt(s.nps_responses)} respostas`} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Com quem falar hoje">
          {talk.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {talk.slice(0, 8).map((t) => (
                <li key={t.contact_id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <Link href={`${base}/clientes/${t.contact_id}`} className="font-medium hover:text-accent">{t.contact_name}</Link>
                    <p className="truncate text-sm text-muted">{t.detail}</p>
                  </div>
                  <Pill tone={t.reason === "insatisfeito" ? "bad" : t.reason === "confirmar" ? "brand" : "warn"}>{TALK_REASON[t.reason]}</Pill>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>Ninguém na lista hoje.</Empty>
          )}
        </Card>

        <Card title="Esperando resposta da equipe">
          {waiting.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {waiting.map((w) => (
                <li key={w.conversation_id} className="py-2.5">
                  <Link href={`${base}/conversas?c=${w.conversation_id}`} className="flex items-center justify-between gap-3 hover:text-accent">
                    <span className="font-medium">{w.contact_name}</span>
                    <span className="flex items-center gap-2 text-xs text-muted"><ChannelBadge kind={w.channel} short /> desde {formatTime(w.since)}</span>
                  </Link>
                  <p className="truncate text-sm text-muted">{w.last_text}</p>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>Ninguém esperando. 🎉</Empty>
          )}
        </Card>

        <Card title="Conversas por canal">
          {s.by_channel.length ? (
            <Bars rows={s.by_channel.map((c) => ({ label: CHANNEL_LABEL[c.channel] ?? c.channel, value: c.conversations, color: CHANNEL_COLOR[c.channel] }))} />
          ) : (
            <Empty>Sem conversas no período.</Empty>
          )}
        </Card>

        <Card title="Retorno dos anúncios">
          {ads.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted">
                  <tr><th className="pb-2 font-normal">Anúncio</th><th className="pb-2 text-right font-normal">Contatos</th><th className="pb-2 text-right font-normal">Agendamentos</th><th className="pb-2 text-right font-normal">Vendas</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {ads.map((a) => (
                    <tr key={a.ad_id}>
                      <td className="py-2">{a.name}</td>
                      <td className="py-2 text-right">{formatInt(a.contacts)}</td>
                      <td className="py-2 text-right">{formatInt(a.booked)}</td>
                      <td className="py-2 text-right font-medium">{formatBRL(a.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>Nenhum anúncio trouxe contatos no período.</Empty>
          )}
        </Card>
      </div>
    </>
  );
}
