import Link from "next/link";
import { Bars, Card, ChannelBadge, Empty, Kpi, PageHeader, Pill } from "@/components/ui";
import { CHANNEL_COLOR, CHANNEL_LABEL, TALK_REASON } from "@/lib/channels";
import { getClientBySlug } from "@/lib/data";
import { formatDuration, formatInt, formatTime } from "@/lib/format";
import { adsReturn, afterHours, alerts, change, closeReasons, messageHeatmap, panelCompare, replyLayers, type ServiceRow, serviceDashboard, talkToday, waitingReply } from "@/lib/metrics";
import { PERIODS, panelPeriod } from "@/lib/period";

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const DOW = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const share = (part: number, total: number) => (total > 0 ? `${Math.round((part / total) * 100)}%` : "—");

// Dashboard: atendimento (IA × equipe), agenda e clientes numa tela só, sem número repetido.
// Tudo calculado no banco (panel_summary, service_dashboard, message_heatmap, after_hours, reply_layers, ads_return).
export default async function Dashboard({ params, searchParams }: PageProps<"/c/[slug]">) {
  const { slug } = await params;
  const { periodo } = await searchParams;
  const client = await getClientBySlug(slug);
  const period = panelPeriod(typeof periodo === "string" ? periodo : undefined);
  const [{ current: s, previous: p }, d, heat, off, layers, ads, waiting, talk, reasons, a] = await Promise.all([
    panelCompare(client.id, period.from, period.to), serviceDashboard(client.id, period.from, period.to), messageHeatmap(client.id, period.from, period.to),
    afterHours(client.id, period.from, period.to), replyLayers(client.id, period.from, period.to), adsReturn(client.id, period.from, period.to),
    waitingReply(client.id), talkToday(client.id), closeReasons(client.id, period.from, period.to), alerts(client.id),
  ]);
  const max = Math.max(1, ...heat.map((h) => h.inbound));
  const cell = (dow: number, hour: number) => heat.find((h) => h.dow === dow && h.hour === hour);
  const base = `/c/${slug}`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={client.name}
        title="Dashboard"
        subtitle={`O que a Naya (IA) e a equipe fizeram. Setas comparam com ${period.compare}.`}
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
        <Link href={`${base}/conversas?status=espera`} className="flex items-center justify-between gap-3 rounded-2xl bg-accent px-5 py-4 text-white hover:opacity-95">
          <span className="font-medium">{waiting.length === 1 ? "1 pessoa espera" : `${waiting.length} pessoas esperam`} resposta da equipe</span>
          <span className="text-sm">Responder →</span>
        </Link>
      )}
      {a.pending_approval > 0 && (
        <Link href={`${base}/agenda`} className="flex items-center justify-between gap-3 rounded-2xl bg-warn px-5 py-4 text-white hover:opacity-95">
          <span className="font-medium">{a.pending_approval === 1 ? "1 agendamento espera" : `${a.pending_approval} agendamentos esperam`} aprovação (pedidos pelo site ou pela Naya)</span>
          <span className="text-sm">Ver na Agenda →</span>
        </Link>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Atendimento</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <Kpi label="Conversas" value={formatInt(s.conversations)} delta={change(s.conversations, p.conversations)} hint={`${formatInt(d.answered)} respondidas (${pct(d.answered_rate)})`} />
          <Kpi label="Resolvidas só pela IA" value={pct(s.ai_only_rate)} hint={`${formatInt(s.ai_only)} de ${formatInt(s.conversations)} · equipe ${share(d.by_team, d.by_ai + d.by_team)}`} />
          <Kpi label="1ª resposta da IA" value={formatDuration(d.avg_first_response_ai_s)} hint="tempo médio" />
          <Kpi label="Espera pela equipe" value={formatDuration(d.avg_wait_team_s)} hint={`${formatInt(s.handoffs)} transferência(s)`} />
          <Kpi label="Atendimento da equipe" value={formatDuration(d.avg_handling_s)} hint="da transferência ao encerramento" />
          <Kpi label="Fora do horário" value={formatInt(off.inbound)} hint={`${pct(off.answered_ai_rate)} respondidas pela IA`} />
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Agenda e clientes</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          <Kpi label="Agendamentos" value={formatInt(s.booked)} delta={change(s.booked, p.booked)} hint={`IA ${share(d.booked_ai, d.booked_ai + d.booked_team + d.booked_online)} · equipe ${share(d.booked_team, d.booked_ai + d.booked_team + d.booked_online)} · online ${share(d.booked_online, d.booked_ai + d.booked_team + d.booked_online)}`} />
          <Kpi label="Comparecimento" value={pct(s.attendance_rate)} hint={`${formatInt(s.attended)} compareceram`} />
          <Kpi label="Faltas" value={formatInt(s.no_show)} delta={change(s.no_show, p.no_show)} invert />
          <Kpi label="Novos contatos" value={formatInt(s.new_contacts)} delta={change(s.new_contacts, p.new_contacts)} />
          <Kpi label="NPS" value={s.nps === null ? "—" : String(s.nps)} hint={`${formatInt(s.nps_responses)} respostas · IA ${d.nps_ai ?? "—"} · equipe ${d.nps_team ?? "—"}`} />
        </div>
      </section>

      <Card title="Naya (IA) × equipe" note="quem fez o quê no período">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr><th className="py-1.5 font-medium">Indicador</th><th className="py-1.5 font-medium text-accent">Naya (IA)</th><th className="py-1.5 font-medium">Equipe</th><th className="w-1/3 py-1.5 font-medium">Divisão</th></tr>
            </thead>
            <tbody>
              {[
                { label: "Conversas atendidas", ai: d.by_ai, team: d.by_team, fmt: formatInt },
                { label: "Agendamentos feitos", ai: d.booked_ai, team: d.booked_team, fmt: formatInt },
              ].map((r) => (
                <tr key={r.label} className="border-t border-line">
                  <td className="py-2">{r.label}</td>
                  <td className="py-2 tabular-nums">{r.fmt(r.ai)} <span className="text-xs text-muted">({share(r.ai, r.ai + r.team)})</span></td>
                  <td className="py-2 tabular-nums">{r.fmt(r.team)} <span className="text-xs text-muted">({share(r.team, r.ai + r.team)})</span></td>
                  <td className="py-2">
                    <div className="flex h-2.5 overflow-hidden rounded-full bg-ground" aria-hidden>
                      <span className="bg-accent" style={{ width: share(r.ai, r.ai + r.team) === "—" ? "0%" : share(r.ai, r.ai + r.team) }} />
                      <span className="bg-side" style={{ width: share(r.team, r.ai + r.team) === "—" ? "0%" : share(r.team, r.ai + r.team) }} />
                    </div>
                  </td>
                </tr>
              ))}
              <tr className="border-t border-line">
                <td className="py-2">1ª resposta (tempo médio)</td>
                <td className="py-2 tabular-nums">{formatDuration(d.avg_first_response_ai_s)}</td>
                <td className="py-2 tabular-nums">{formatDuration(d.avg_first_response_team_s)}</td>
                <td className="py-2 text-xs text-muted">{d.avg_first_response_ai_s && d.avg_first_response_team_s ? `a IA responde ${Math.max(1, Math.round(d.avg_first_response_team_s / Math.max(1, d.avg_first_response_ai_s)))}× mais rápido` : ""}</td>
              </tr>
              <tr className="border-t border-line">
                <td className="py-2">NPS</td>
                <td className="py-2 tabular-nums">{d.nps_ai ?? "—"} <span className="text-xs text-muted">({formatInt(d.nps_ai_responses ?? 0)} resp.)</span></td>
                <td className="py-2 tabular-nums">{d.nps_team ?? "—"} <span className="text-xs text-muted">({formatInt(d.nps_team_responses ?? 0)} resp.)</span></td>
                <td className="py-2" />
              </tr>
            </tbody>
          </table>
        </div>
        <p className="mt-2 flex gap-4 text-xs text-muted"><span><span className="mr-1 inline-block size-2 rounded-full bg-accent" />Naya (IA)</span><span><span className="mr-1 inline-block size-2 rounded-full bg-side" />Equipe</span></p>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Com quem falar hoje">
          {talk.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {talk.slice(0, 8).map((t) => (
                <li key={t.contact_id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <Link href={`${base}/contatos/${t.contact_id}`} className="font-medium hover:text-accent">{t.contact_name}</Link>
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

      <div className="grid gap-6 lg:grid-cols-2">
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
        <Card title="O que os anúncios trouxeram">
          {ads.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted">
                  <tr><th className="pb-2 font-normal">Anúncio</th><th className="pb-2 text-right font-normal">Contatos</th><th className="pb-2 text-right font-normal">Agendamentos</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {ads.map((a) => (
                    <tr key={a.ad_id}>
                      <td className="py-2">{a.name}</td>
                      <td className="py-2 text-right">{formatInt(a.contacts)}</td>
                      <td className="py-2 text-right font-medium">{formatInt(a.booked)}</td>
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

      <Card title="Principais números de cada atendente" note="conversas que passaram para a equipe">
        <AttendantTable rows={d.by_attendant} teamTotal={d.by_team} ai={{ conversations: d.by_ai, firstResponse: d.avg_first_response_ai_s, booked: d.booked_ai, nps: d.nps_ai, npsN: d.nps_ai_responses }} />
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title="Motivos de encerramento" note="escolhidos pela equipe ao encerrar">
          {reasons.length ? <Bars rows={reasons.map((r) => ({ label: r.reason, value: r.total }))} /> : <Empty>Nenhuma conversa encerrada no período.</Empty>}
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

function AttendantTable({ rows, teamTotal, ai }: { rows: ServiceRow[]; teamTotal: number; ai: { conversations: number; firstResponse: number | null; booked: number; nps: number | null; npsN: number | null } }) {
  const th = "py-1.5 text-right font-medium";
  const td = "py-2 text-right tabular-nums";
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] text-sm">
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="py-1.5 font-medium">Quem</th><th className={th}>Conversas</th><th className={th}>% da equipe</th><th className={th}>1ª resposta</th>
            <th className={th}>Espera</th><th className={th}>Duração</th><th className={th}>Encerradas</th><th className={th}>Agendamentos</th><th className={th}>NPS</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-line bg-accent-soft/40">
            <td className="py-2 font-medium">Naya (IA)</td><td className={td}>{formatInt(ai.conversations)}</td><td className={td}>—</td><td className={td}>{formatDuration(ai.firstResponse)}</td>
            <td className={td}>na hora</td><td className={td}>—</td><td className={td}>—</td><td className={td}>{formatInt(ai.booked)}</td>
            <td className={td}>{ai.nps ?? "—"}{ai.npsN ? <span className="text-xs text-muted"> ({ai.npsN})</span> : null}</td>
          </tr>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-line">
              <td className="py-2">{r.name}</td>
              <td className={td}>{formatInt(r.conversations)}</td>
              <td className={td}>{teamTotal > 0 ? `${Math.round((r.conversations / teamTotal) * 100)}%` : "—"}</td>
              <td className={td}>{formatDuration(r.avg_first_response_s ?? null)}</td>
              <td className={td}>{formatDuration(r.avg_wait_s)}</td>
              <td className={td}>{formatDuration(r.avg_handling_s)}</td>
              <td className={td}>{formatInt(r.closed ?? 0)}</td>
              <td className={td}>{formatInt(r.booked ?? 0)}</td>
              <td className={td}>{r.nps ?? "—"}{r.nps_responses ? <span className="text-xs text-muted"> ({r.nps_responses})</span> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="pt-2 text-xs text-muted">Nenhuma conversa com a equipe no período.</p>}
    </div>
  );
}

