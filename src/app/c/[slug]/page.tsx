import Link from "next/link";
import { BarList, CHART_PRIMARY, Gauge, PieChart, SplitBar, Sparkline, StackedBars } from "@/components/charts";
import { Card, Delta, Empty, NoAccess, PageHeader } from "@/components/ui";
import { CHANNEL_COLOR, channelName } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { canSeeDashboard } from "@/lib/read-access";
import { formatDuration, formatInt, plural } from "@/lib/format";
import { afterHours, alerts, change, closeReasons, conversationPath, messageHeatmap, npsReport, panelCompare, replyLayers, type ServiceRow, serviceDashboard, waitingReply } from "@/lib/metrics";
import { PERIODS, panelPeriod } from "@/lib/period";
import { isModuleOff } from "@/lib/module-access-data";
import { OnboardingNotice } from "@/components/onboarding-notice";
import { onboardingNoticeFor } from "./onboarding/actions";

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const DOW = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const share = (part: number, total: number) => (total > 0 ? `${Math.round((part / total) * 100)}%` : "—");

// Dashboard: atendimento (IA × equipe), agenda e clientes numa tela só, sem número repetido.
// Tudo calculado no banco (panel_summary, service_dashboard, message_heatmap, after_hours, reply_layers).
export default async function Dashboard({ params, searchParams }: PageProps<"/c/[slug]">) {
  const { slug } = await params;
  const { periodo } = await searchParams;
  const client = await getClientBySlug(slug);
  // F57 (fase 1): o painel exige ao menos uma permissão operacional; cada cartão segue a área (agenda e satisfação). Atendimento fica aberto a quem entra (decisão do dono).
  const perms = await myPerms(client.id);
  if (!canSeeDashboard(perms)) return <NoAccess area="Dashboard" />;
  const canNps = hasPerm(perms, "nps");
  // Agenda como módulo comercial: desligada (enforcement on), somem os cartões, colunas e linhas de agendamento. Sem a permissão da Agenda, o efeito é o mesmo.
  const agendaOff = (await isModuleOff(client.id, "agenda", "ui:dashboard")) || !hasPerm(perms, "agenda");
  const period = panelPeriod(typeof periodo === "string" ? periodo : undefined);
  const [{ current: s, previous: p }, d, heat, off, layers, waiting, reasons, a, nps, path] = await Promise.all([
    panelCompare(client.id, period.from, period.to), serviceDashboard(client.id, period.from, period.to), messageHeatmap(client.id, period.from, period.to),
    afterHours(client.id, period.from, period.to), replyLayers(client.id, period.from, period.to),
    waitingReply(client.id), closeReasons(client.id, period.from, period.to), alerts(client.id), npsReport(client.id, period.from, period.to),
    conversationPath(client.id, period.from, period.to),
  ]);
  const max = Math.max(1, ...heat.map((h) => h.inbound));
  const cell = (dow: number, hour: number) => heat.find((h) => h.dow === dow && h.hour === hour);
  const base = `/c/${slug}`;
  const onboarding = await onboardingNoticeFor(slug); // só o dono; nunca derruba o painel

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={client.name}
        title="Dashboard"
        subtitle={`O que a Naya (IA) e a equipe fizeram. Setas comparam com ${period.compare.endsWith("anteriores") ? "os " : ""}${period.compare}.`}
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

      <OnboardingNotice slug={slug} state={onboarding} where="painel" />

      {waiting.length > 0 && hasPerm(perms, "conversas") && ( /* F57: o atalho leva a Conversas; sem a permissão a tela diria "sem acesso" */
        <Link href={`${base}/conversas?status=espera`} className="flex items-center justify-between gap-3 rounded-2xl bg-accent px-5 py-4 text-white hover:opacity-95">
          <span className="font-medium">{waiting.length === 1 ? "1 pessoa espera" : `${waiting.length} pessoas esperam`} resposta da equipe</span>
          <span className="text-sm">Responder</span>
        </Link>
      )}
      {!agendaOff && a.pending_approval > 0 && (
        <Link href={`${base}/agenda`} className="flex items-center justify-between gap-3 rounded-2xl bg-warn px-5 py-4 text-white hover:opacity-95">
          <span className="font-medium">{a.pending_approval === 1 ? "1 agendamento espera" : `${a.pending_approval} agendamentos esperam`} aprovação (pedidos pelo site ou pela Naya)</span>
          <span className="text-sm">Ver na Agenda</span>
        </Link>
      )}

      {/* Resumo visual: satisfação, quanto a IA resolve sozinha e o caminho da agenda. */}
      <section className={`grid grid-cols-1 gap-4 ${canNps ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
        {canNps && <Card title="Satisfação (NPS)" note={`${formatInt(s.nps_responses)} respostas`} className="gap-3">
          <div className="flex flex-col items-center gap-1">
            <Gauge value={s.nps} min={-100} max={100} caption="de -100 a 100" tone={s.nps === null ? undefined : s.nps < 0 ? "var(--color-bad)" : s.nps < 50 ? "var(--color-warn)" : "var(--color-ok)"} />
            <Delta value={change(s.nps, p.nps)} />
          </div>
          <SplitBar format={formatInt} parts={[
            { label: "Promotores", value: nps.promoters, color: "var(--color-ok)" },
            { label: "Neutros", value: nps.passives, color: "var(--color-warn)" },
            { label: "Detratores", value: nps.detractors, color: "var(--color-bad)" },
          ]} />
          <Sparkline label="Evolução do NPS no período" points={nps.series.map((t) => ({ label: t.m, value: t.nps }))} />
          <p className="text-xs text-muted">IA <b className="text-ink">{d.nps_ai ?? "—"}</b> · equipe <b className="text-ink">{d.nps_team ?? "—"}</b></p>
        </Card>}

        <Card title="Atendimento" note={`${formatInt(s.conversations)} conversas`} className="gap-3">
          {s.conversations === 0 ? <Empty>Sem conversas no período. Os números aparecem aqui quando elas chegarem.</Empty> : <>
            <div className="flex flex-col items-center gap-1">
              <Gauge value={s.ai_only_rate === null ? null : Math.round(s.ai_only_rate * 100)} display={pct(s.ai_only_rate)} caption="resolvidas só pela IA" />
              <span className="flex items-center gap-1.5 text-xs text-muted">conversas <Delta value={change(s.conversations, p.conversations)} /></span>
            </div>
            <SplitBar format={formatInt} parts={[
              { label: "Só pela IA", value: s.ai_only, color: CHART_PRIMARY },
              { label: "Com a equipe", value: Math.max(0, s.conversations - s.ai_only - s.no_reply), color: "var(--color-accent)" },
              { label: "Sem resposta", value: s.no_reply, color: "var(--color-muted)" },
            ]} />
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line pt-3 text-sm">
              <div><dt className="text-xs text-muted">1ª resposta da IA</dt><dd className="font-semibold">{formatDuration(d.avg_first_response_ai_s)}</dd></div>
              <div><dt className="text-xs text-muted">Espera pela equipe</dt><dd className="font-semibold">{formatDuration(d.avg_wait_team_s)}</dd></div>
              <div><dt className="text-xs text-muted">Atendimento da equipe</dt><dd className="font-semibold">{formatDuration(d.avg_handling_s)}</dd></div>
              <div><dt className="text-xs text-muted">Respondidas</dt><dd className="font-semibold">{pct(d.answered_rate)}</dd></div>
            </dl>
          </>}
        </Card>

        <Card title={agendaOff ? "Clientes" : "Agenda e clientes"} note={agendaOff ? undefined : `${formatInt(s.booked)} agendamentos`} className="gap-3">
          {agendaOff && <div className="flex flex-col items-center gap-1 py-4">
            <b className="font-display text-5xl tabular-nums">{formatInt(s.new_contacts)}</b>
            <span className="flex items-center gap-1.5 text-sm text-muted">novos contatos {(s.new_contacts > 0 || p.new_contacts > 0) && <Delta value={change(s.new_contacts, p.new_contacts)} />}</span>
          </div>}
          {!agendaOff && <div className="flex flex-col items-center gap-1">
            <Gauge value={s.attendance_rate === null ? null : Math.round(s.attendance_rate * 100)} display={pct(s.attendance_rate)} caption="comparecimento" />
            <span className="flex items-center gap-1.5 text-xs text-muted">agendamentos <Delta value={change(s.booked, p.booked)} /></span>
          </div>}
          {!agendaOff && <BarList format={formatInt} items={[
            { label: "Agendamentos", value: s.booked, color: CHART_PRIMARY },
            { label: "Compareceram", value: s.attended, color: "var(--color-ok)" },
            { label: "Faltas", value: s.no_show, color: "var(--color-bad)" },
            { label: "Cancelados", value: s.canceled, color: "var(--color-warn)" },
          ]} />}
          <p className="text-xs text-muted">{!agendaOff && <>Novos contatos <b className="text-ink">{formatInt(s.new_contacts)}</b> <Delta value={change(s.new_contacts, p.new_contacts)} /> · </>}{agendaOff ? "Fora" : "fora"} do horário <b className="text-ink">{formatInt(off.inbound)}</b>{off.inbound > 0 && ` (${pct(off.answered_ai_rate)} pela IA)`}</p>
        </Card>
      </section>

      <Card title="Naya (IA) × equipe" note="quem fez o quê no período">
        <StackedBars
          items={[
            { label: "Conversas atendidas", values: [d.by_ai, d.by_team] },
            ...(agendaOff ? [] : [{ label: "Agendamentos feitos", values: [d.booked_ai, d.booked_team] }]),
          ]}
          parts={[{ label: "Naya (IA)", color: CHART_PRIMARY }, { label: "Equipe", color: "var(--color-accent)" }]}
          format={formatInt}
        />
        <div className="mt-4 grid grid-cols-1 gap-x-6 gap-y-1.5 border-t border-line pt-3 text-sm sm:grid-cols-2">
          <p>1ª resposta: <b>{formatDuration(d.avg_first_response_ai_s)}</b> (IA) × <b>{formatDuration(d.avg_first_response_team_s)}</b> (equipe)</p>
          {canNps && <p>NPS: <b>{d.nps_ai ?? "—"}</b> (IA, {formatInt(d.nps_ai_responses ?? 0)} resp.) × <b>{d.nps_team ?? "—"}</b> (equipe, {formatInt(d.nps_team_responses ?? 0)} resp.)</p>}
        </div>
      </Card>

      <Card title="Caminho das conversas" note={`${formatInt(path.total)} conversas no período`}>
        {path.total ? (
          <div className="flex flex-col gap-3">
            {([
              { label: "A Naya resolveu", value: path.ia, closed: path.ia_closed, color: CHART_PRIMARY, hint: "a IA respondeu e não precisou da equipe" },
              { label: "Foi para a equipe", value: path.equipe, closed: path.equipe_closed, color: "var(--color-accent)", hint: "passou para a equipe ou alguém da equipe respondeu" },
              { label: "Ficou sem resposta", value: path.sem_resposta, closed: path.sem_resposta_closed, color: "var(--color-warn)", hint: "ninguém respondeu no período" },
            ]).map((r) => (
              <div key={r.label} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span><b>{r.label}</b> <span className="text-xs text-muted">· {r.hint}</span></span>
                  <span className="shrink-0 tabular-nums"><b>{formatInt(r.value)}</b> <span className="text-xs text-muted">({pct(path.total ? r.value / path.total : null)}) · {formatInt(r.closed)} {plural(r.closed, "encerrada", "encerradas")}</span></span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-ground"><div className="h-full rounded-full" style={{ width: `${path.total ? (100 * r.value) / path.total : 0}%`, background: r.color }} /></div>
              </div>
            ))}
            <p className="text-xs text-muted">Cada conversa entra em um grupo só. Encerradas: {formatInt(path.ia_closed + path.equipe_closed + path.sem_resposta_closed)} de {formatInt(path.total)}.</p>
          </div>
        ) : <Empty>Sem conversas no período.</Empty>}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Conversas por canal">
          {d.by_channel.length ? (
            <PieChart items={d.by_channel.map((c) => ({ label: c.channel === "whatsapp_gateway" && d.by_channel.some((o) => o.channel === "whatsapp") ? "WhatsApp por QR" : channelName(c.channel) ?? c.channel, value: c.conversations, color: CHANNEL_COLOR[c.channel] }))} format={formatInt} center={formatInt(s.conversations)} />
          ) : <Empty>Sem conversas no período.</Empty>}
        </Card>

        <Card title="Quem respondeu pela Naya" note={`${pct(layers.without_ai_rate)} sem usar IA`}>
          {layers.total ? (
            <>
              <PieChart items={[
                { label: "Cérebro direto (sem IA)", value: layers.cerebro, color: "var(--color-ok)" },
                { label: agendaOff ? "Dados da empresa: preços e serviços (sem IA)" : "Dados da empresa: preços e agenda (sem IA)", value: layers.dados, color: "color-mix(in srgb, var(--color-ok) 50%, white)" },
                { label: "Menu com números (sem IA)", value: layers.menu, color: "var(--color-accent)" },
                { label: "IA", value: layers.ia, color: CHART_PRIMARY },
              ]} format={formatInt} center={formatInt(layers.total)} />
              <p className="mt-3 text-xs text-muted">Quanto mais perguntas e respostas no Cérebro, mais a Naya responde sem IA (e sem custo). Configure a ordem em Configurações › Inteligência artificial.</p>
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
                    <span key={hour} className="aspect-square rounded-sm border border-line/60" style={{ background: c ? `color-mix(in srgb, var(--color-icon) ${Math.round(alpha * 100)}%, transparent)` : undefined }}
                      title={c ? `${label} ${hour}h: ${c.inbound} ${plural(c.inbound, "mensagem", "mensagens")} · IA respondeu ${c.answered_ai} · equipe ${c.answered_team}` : `${label} ${hour}h: nenhuma`} />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </Card>

      <Card title="Mensagens fora do horário" note="a Naya atende 24 horas">
        <p className="text-sm text-muted">
          {formatInt(off.inbound)} {plural(off.inbound, "mensagem chegou", "mensagens chegaram")} fora do horário de atendimento; a IA respondeu {formatInt(off.answered_ai)} ({pct(off.answered_ai_rate)}), em média em {formatDuration(off.avg_ai_s)}.
        </p>
        {off.latest?.length ? (
          <ul className="flex flex-col divide-y divide-line text-sm">
            {off.latest.map((l, i) => (
              <li key={i} className="flex justify-between py-1.5"><span className="font-mono text-xs">{l.at}</span><span className={l.replied_by === "ia" ? "text-ok" : "text-muted"}>{l.replied_by === "ia" ? "respondida pela IA" : l.replied_by === "equipe" ? "respondida pela equipe" : "sem resposta"}</span></li>
            ))}
          </ul>
        ) : null}
      </Card>

      <Card title="Principais números de cada atendente" note="conversas que passaram para a equipe">
        <AttendantTable agendaOff={agendaOff} rows={d.by_attendant} teamTotal={d.by_team} ai={{ conversations: d.by_ai, firstResponse: d.avg_first_response_ai_s, booked: d.booked_ai, nps: d.nps_ai, npsN: d.nps_ai_responses }} />
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title="Motivos de encerramento" note="escolhidos pela equipe ao encerrar">
          {reasons.length ? <PieChart items={reasons.map((r) => ({ label: r.reason, value: r.total }))} format={formatInt} /> : <Empty>Nenhuma conversa encerrada no período.</Empty>}
        </Card>
        <Card title="Por setor">
          <ServiceTable rows={d.by_department} empty="Nenhuma conversa transferida para um setor no período." />
          <p className="text-xs text-muted">Setores e quem faz parte de cada um: Configurações › Usuários e permissões.</p>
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

function AttendantTable({ agendaOff, rows, teamTotal, ai }: { agendaOff: boolean; rows: ServiceRow[]; teamTotal: number; ai: { conversations: number; firstResponse: number | null; booked: number; nps: number | null; npsN: number | null } }) {
  const th = "py-1.5 text-right font-medium";
  const td = "py-2 text-right tabular-nums";
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] text-sm">
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="py-1.5 font-medium">Quem</th><th className={th}>Conversas</th><th className={th}>% da equipe</th><th className={th}>1ª resposta</th>
            <th className={th}>Espera</th><th className={th}>Duração</th><th className={th}>Encerradas</th>{!agendaOff && <th className={th}>Agendamentos</th>}<th className={th}>NPS</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-line bg-accent-soft/40">
            <td className="py-2 font-medium">Naya (IA)</td><td className={td}>{formatInt(ai.conversations)}</td><td className={td}>—</td><td className={td}>{formatDuration(ai.firstResponse)}</td>
            <td className={td}>na hora</td><td className={td}>—</td><td className={td}>—</td>{!agendaOff && <td className={td}>{formatInt(ai.booked)}</td>}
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
              {!agendaOff && <td className={td}>{formatInt(r.booked ?? 0)}</td>}
              <td className={td}>{r.nps ?? "—"}{r.nps_responses ? <span className="text-xs text-muted"> ({r.nps_responses})</span> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="pt-2 text-xs text-muted">Nenhuma conversa com a equipe no período.</p>}
    </div>
  );
}

