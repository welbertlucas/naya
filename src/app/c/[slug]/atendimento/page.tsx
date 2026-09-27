import Link from "next/link";
import { Bars, Card, Empty, Kpi, PageHeader } from "@/components/ui";
import { CHANNEL_COLOR, CHANNEL_LABEL } from "@/lib/channels";
import { getClientBySlug } from "@/lib/data";
import { formatDuration, formatInt } from "@/lib/format";
import { afterHours, messageHeatmap, replyLayers, type ServiceRow, serviceDashboard } from "@/lib/metrics";
import { PERIODS, panelPeriod } from "@/lib/period";

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const DOW = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

// Painel de atendimento: o que a IA fez e o que a equipe fez. Números das funções service_dashboard,
// message_heatmap e after_hours do banco.
export default async function ServicePage({ params, searchParams }: PageProps<"/c/[slug]/atendimento">) {
  const { slug } = await params;
  const { periodo } = await searchParams;
  const client = await getClientBySlug(slug);
  const period = panelPeriod(typeof periodo === "string" ? periodo : undefined);
  const [d, heat, off, layers] = await Promise.all([
    serviceDashboard(client.id, period.from, period.to), messageHeatmap(client.id, period.from, period.to), afterHours(client.id, period.from, period.to), replyLayers(client.id, period.from, period.to),
  ]);
  const max = Math.max(1, ...heat.map((h) => h.inbound));
  const cell = (dow: number, hour: number) => heat.find((h) => h.dow === dow && h.hour === hour);
  const base = `/c/${slug}/atendimento`;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Painel de atendimento" subtitle="O que a Naya (IA) resolveu e o que a equipe fez.">
        <div className="flex rounded-lg border border-line bg-surface p-1 text-sm">
          {PERIODS.map((x) => (
            <Link key={x.key} href={`${base}?periodo=${x.key}`} className={`rounded-md px-3 py-1.5 ${x.key === period.key ? "bg-ink text-white" : "text-muted hover:text-ink"}`}>{x.label}</Link>
          ))}
        </div>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Conversas" value={formatInt(d.conversations)} hint={`${formatInt(d.answered)} respondidas (${pct(d.answered_rate)})`} />
        <Kpi label="Resolvidas só pela IA" value={formatInt(d.by_ai)} hint={`${formatInt(d.by_team)} com a equipe`} />
        <Kpi label="1ª resposta da IA" value={formatDuration(d.avg_first_response_ai_s)} hint="tempo médio" />
        <Kpi label="Espera pela equipe" value={formatDuration(d.avg_wait_team_s)} hint={`depois de ${formatInt(d.handoffs)} transferência(s)`} />
        <Kpi label="Agendamentos pela IA" value={formatInt(d.booked_ai)} hint={`${formatInt(d.booked_team)} pela equipe · ${formatInt(d.booked_online)} online`} />
        <Kpi label="Duração do atendimento da equipe" value={formatDuration(d.avg_handling_s)} hint="da transferência ao encerramento" />
        <Kpi label="NPS da IA" value={d.nps_ai === null ? "—" : String(d.nps_ai)} hint={`${formatInt(d.nps_ai_responses ?? 0)} respostas`} />
        <Kpi label="Fora do horário" value={formatInt(off.inbound)} hint={`${pct(off.answered_ai_rate)} respondidas pela IA`} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Conversas por canal">
          {d.by_channel.length ? (
            <>
              <Bars rows={d.by_channel.map((c) => ({ label: CHANNEL_LABEL[c.channel] ?? c.channel, value: c.conversations, color: CHANNEL_COLOR[c.channel] }))} />
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted"><tr><th className="py-1.5 font-medium">Canal</th><th className="py-1.5 text-right font-medium">Conversas</th><th className="py-1.5 text-right font-medium">Respondidas</th><th className="py-1.5 text-right font-medium">Só pela IA</th></tr></thead>
                <tbody>
                  {d.by_channel.map((c) => (
                    <tr key={c.channel} className="border-t border-line">
                      <td className="py-1.5">{CHANNEL_LABEL[c.channel] ?? c.channel}</td>
                      <td className="py-1.5 text-right tabular-nums">{formatInt(c.conversations)}</td>
                      <td className="py-1.5 text-right tabular-nums">{formatInt(c.answered)}</td>
                      <td className="py-1.5 text-right tabular-nums">{formatInt(c.by_ai)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : <Empty>Sem conversas no período.</Empty>}
        </Card>

        <Card title="Quem respondeu pela Naya" note={`${pct(layers.without_ai_rate)} sem usar IA`}>
          {layers.total ? (
            <>
              <Bars rows={[
                { label: "Cérebro direto (sem IA)", value: layers.cerebro, color: "#1D7A45" },
                { label: "Dados da empresa: preços e agenda (sem IA)", value: layers.dados, color: "#4CA36F" },
                { label: "Menu com números (sem IA)", value: layers.menu, color: "#B9A4FF" },
                { label: "IA", value: layers.ia, color: "#6B46E5" },
              ]} />
              <p className="mt-3 text-xs text-muted">Quanto mais perguntas e respostas no Cérebro, mais a Naya responde sem IA (e sem custo). Configure a ordem em Configurações → Inteligência artificial.</p>
            </>
          ) : <Empty>Sem respostas da Naya no período.</Empty>}
        </Card>

        <Card title="Mensagens fora do horário" note="a Naya atende 24 horas">
          <p className="text-sm text-muted">
            {formatInt(off.inbound)} mensagem(ns) chegaram fora do horário de atendimento; a IA respondeu {formatInt(off.answered_ai)} ({pct(off.answered_ai_rate)}), em média em {formatDuration(off.avg_ai_s)}.
          </p>
          {off.latest?.length ? (
            <ul className="flex flex-col divide-y divide-line text-sm">
              {off.latest.map((l, i) => (
                <li key={i} className="flex justify-between py-1.5"><span className="font-mono text-xs">{l.at}</span><span className={l.replied_by === "ia" ? "text-ok" : "text-muted"}>{l.replied_by === "ia" ? "respondida pela IA" : l.replied_by === "equipe" ? "respondida pela equipe" : "sem resposta"}</span></li>
              ))}
            </ul>
          ) : null}
        </Card>
      </div>

      <Card title="Quando as mensagens chegam" note="mais escuro = mais mensagens · passe o mouse para ver quem respondeu">
        <div className="overflow-x-auto">
          <div className="grid min-w-[720px] gap-1" style={{ gridTemplateColumns: "40px repeat(24, minmax(0, 1fr))" }}>
            <span />
            {Array.from({ length: 24 }, (_, h) => <span key={h} className="text-center text-[10px] text-muted">{h}h</span>)}
            {DOW.map((label, dow) => (
              <div key={label} className="contents">
                <span className="text-xs text-muted">{label}</span>
                {Array.from({ length: 24 }, (_, hour) => {
                  const c = cell(dow, hour);
                  const alpha = c ? 0.12 + 0.88 * (c.inbound / max) : 0;
                  return (
                    <span key={hour} className="aspect-square rounded-sm border border-line/60" style={{ background: c ? `rgba(107,70,229,${alpha.toFixed(2)})` : undefined }}
                      title={c ? `${label} ${hour}h: ${c.inbound} mensagem(ns) · IA respondeu ${c.answered_ai} · equipe ${c.answered_team}` : `${label} ${hour}h: nenhuma`} />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Por atendente">
          <ServiceTable rows={d.by_attendant} empty="Nenhuma conversa com a equipe no período." ai={{ nps: d.nps_ai, conversations: d.by_ai }} />
        </Card>
        <Card title="Por setor">
          <ServiceTable rows={d.by_department} empty="Nenhuma conversa transferida para um setor no período." />
          <p className="text-xs text-muted">Setores e quem faz parte de cada um: Configurações → Usuários e permissões.</p>
        </Card>
      </div>
    </div>
  );
}

function ServiceTable({ rows, empty, ai }: { rows: ServiceRow[]; empty: string; ai?: { nps: number | null; conversations: number } }) {
  if (!rows.length && !ai) return <Empty>{empty}</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted"><tr><th className="py-1.5 font-medium">Quem</th><th className="py-1.5 text-right font-medium">Conversas</th><th className="py-1.5 text-right font-medium">Espera</th><th className="py-1.5 text-right font-medium">Duração</th><th className="py-1.5 text-right font-medium">NPS</th></tr></thead>
        <tbody>
          {ai && (
            <tr className="border-t border-line bg-accent-soft/40">
              <td className="py-1.5 font-medium">Naya (IA)</td><td className="py-1.5 text-right tabular-nums">{formatInt(ai.conversations)}</td>
              <td className="py-1.5 text-right">na hora</td><td className="py-1.5 text-right">—</td><td className="py-1.5 text-right tabular-nums">{ai.nps ?? "—"}</td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-line">
              <td className="py-1.5">{r.name}</td>
              <td className="py-1.5 text-right tabular-nums">{formatInt(r.conversations)}</td>
              <td className="py-1.5 text-right tabular-nums">{formatDuration(r.avg_wait_s)}</td>
              <td className="py-1.5 text-right tabular-nums">{formatDuration(r.avg_handling_s)}</td>
              <td className="py-1.5 text-right tabular-nums">{r.nps ?? "—"}{r.nps_responses ? <span className="text-xs text-muted"> ({r.nps_responses})</span> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="pt-2 text-xs text-muted">{empty}</p>}
    </div>
  );
}
