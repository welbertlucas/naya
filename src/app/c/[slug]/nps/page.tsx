import type React from "react";
import Link from "next/link";
import { PeriodFilter } from "@/components/period-filter";
import { DivergingBars, Gauge, SplitBar } from "@/components/charts";
import { Card, Darkband, NoAccess, Notice, PageHeader, Pill, StarIcon } from "@/components/ui";
import { channelName } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatInt, plural } from "@/lib/format";
import { type NpsGroup, npsReport } from "@/lib/metrics";
import { NPS_PERIODS, npsPeriod } from "@/lib/period";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

// Satisfação (NPS), no desenho do Motriz. Os números vêm da função nps_report do banco. A navegação entre
// Visão geral/Pesquisas/Respostas mora no submenu da sidebar (client-nav.tsx); aqui só o conteúdo da Visão geral.
const ZONE: Record<string, { label: string; tone: "ok" | "warn" | "bad" | "muted" }> = {
  excelencia: { label: "Excelência", tone: "ok" }, qualidade: { label: "Qualidade", tone: "ok" },
  aperfeicoamento: { label: "Aperfeiçoamento", tone: "warn" }, critica: { label: "Crítica", tone: "bad" },
};
const zone = (v: number | null) => (v === null ? null : ZONE[v >= 75 ? "excelencia" : v >= 50 ? "qualidade" : v >= 0 ? "aperfeicoamento" : "critica"]);
const pct = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(1).replace(".", ",")}%`);

export default async function NpsPage({ params, searchParams }: PageProps<"/c/[slug]/nps">) {
  const { slug } = await params;
  const { periodo, de, ate, aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Satisfação" moduleOff={await permBlockedByModule(client.id, "nps", "tela")} />;
  const supabase = await createClient();
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const period = npsPeriod(str(periodo), { de: str(de), ate: str(ate) });
  const { from, to } = period;
  // Período anterior (mesmo tamanho, logo antes de "from") só pra mostrar a variação do NPS — igual à
  // comparação de período já usada no painel principal (panel_compare).
  const prevFrom = new Date(Date.parse(from) - (Date.parse(to) - Date.parse(from))).toISOString();

  const [r, prev, { data: settings }, { count: activeSurveys }] = await Promise.all([
    npsReport(client.id, from, to),
    npsReport(client.id, prevFrom, from),
    supabase.from("client_settings").select("google_review_url, review_min_score").eq("client_id", client.id).maybeSingle(),
    // Ponte pra área de Pesquisas (surveys personalizadas): um atalho na própria Visão geral, não um dado do NPS tradicional.
    supabase.from("surveys").select("*", { count: "exact", head: true }).eq("client_id", client.id).eq("status", "ativa"),
  ]);
  const count = { promotor: r.promoters, passivo: r.passives, detrator: r.detractors };

  const channelCard = (
    <Card title="NPS por canal" note="escala de -100 a 100">
      <DivergingBars max={100} format={(v) => (v > 0 ? `+${v}` : String(v))}
        items={r.by_channel.map((g) => ({ label: `${channelName(g.label) ?? "Outro"} (${g.n})`, value: g.nps }))} />
    </Card>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader eyebrow={client.name} title="Satisfação — Visão geral">
        <PeriodFilter base={`/c/${slug}/nps`} options={NPS_PERIODS} current={period.key} de={period.de} ate={period.ate} />
      </PageHeader>
      <Notice message={aviso} />

      {/* Resumo visual: o NPS no medidor (escala -100 a 100) e, ao lado, como as respostas se dividem e os números de apoio. */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card title="NPS atual" note={period.key === "custom" ? `${fmtYmd(period.de!)} a ${fmtYmd(period.ate!)}` : period.label.toLowerCase()} className="gap-2">
          <div className="flex flex-col items-center gap-2">
            <Gauge value={r.nps} min={-100} max={100} display={r.nps === null ? "—" : r.nps > 0 ? `+${r.nps}` : String(r.nps)} caption="escala de -100 a 100"
              tone={r.nps === null ? undefined : r.nps < 0 ? "var(--color-bad)" : r.nps < 50 ? "var(--color-warn)" : "var(--color-ok)"} />
            <div className="flex flex-wrap items-center justify-center gap-2">
              {zone(r.nps) ? <Pill tone={zone(r.nps)!.tone}>Zona de {zone(r.nps)!.label}</Pill> : <span className="text-xs text-muted">Sem dados</span>}
              {r.nps !== null && prev.nps !== null && (
                <span className={`text-xs font-semibold ${r.nps - prev.nps >= 0 ? "text-ok" : "text-bad"}`}>
                  {r.nps - prev.nps >= 0 ? "▲" : "▼"} {Math.abs(r.nps - prev.nps)} pts <span className="font-normal text-muted">vs. período anterior</span>
                </span>
              )}
            </div>
          </div>
        </Card>

        <Card title="Como as pessoas responderam" note={`${formatInt(r.responses)} respostas`} className="gap-4">
          <SplitBar format={formatInt} parts={[
            { label: "Promotores", value: count.promotor, color: "var(--color-ok)" },
            { label: "Neutros", value: count.passivo, color: "var(--color-warn)" },
            { label: "Detratores", value: count.detrator, color: "var(--color-bad)" },
          ]} />
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 border-t border-line pt-4 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted">Total de respostas</dt>
              <dd className="font-display text-2xl font-bold tabular-nums">{formatInt(r.responses)}</dd>
              <span className="text-xs text-muted">de {formatInt(r.sent)} pesquisas enviadas</span>
            </div>
            <div>
              <dt className="text-xs text-muted">Taxa de resposta</dt>
              <dd className="flex items-baseline gap-2">
                <span className="font-display text-2xl font-bold tabular-nums">{pct(r.response_rate)}</span>
                {r.response_rate !== null && prev.response_rate !== null && (
                  <span className={`text-xs font-semibold ${r.response_rate - prev.response_rate >= 0 ? "text-ok" : "text-bad"}`}>
                    {r.response_rate - prev.response_rate >= 0 ? "▲" : "▼"} {Math.abs(Math.round((r.response_rate - prev.response_rate) * 1000) / 10)} pp
                  </span>
                )}
              </dd>
              <div className="mt-1 h-1.5 rounded-full bg-ground" role="img" aria-label={`Taxa de resposta: ${pct(r.response_rate)}`}>
                <div className="h-1.5 rounded-full bg-accent" style={{ width: `${Math.min(100, Math.round((r.response_rate ?? 0) * 100))}%` }} />
              </div>
            </div>
            <div>
              <dt className="text-xs text-muted">Pesquisas ativas</dt>
              <dd className="font-display text-2xl font-bold tabular-nums">{formatInt(activeSurveys ?? 0)}</dd>
              <Link href={`/c/${slug}/nps/pesquisas?status=ativa`} className="text-xs text-accent hover:underline">Ver todas</Link>
            </div>
          </dl>
        </Card>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Evolução do NPS" note={period.key === "custom" ? `${fmtYmd(period.de!)} a ${fmtYmd(period.ate!)}` : period.label.toLowerCase()}>
          <NpsTrendChart trend={r.series} unit={r.series_unit} />
        </Card>
        <Card title="Pontos de contato">
          <ul className="flex flex-col divide-y divide-line [&>li]:py-2.5 [&>li:first-child]:pt-0">
            {[...r.by_touchpoint.map((g) => ({ g, items: null as NpsGroup[] | null })), ...(r.professionals ? [{ g: r.professionals as NpsGroup, items: r.professionals.items }] : [])]
              .sort((a, b) => b.g.avg - a.g.avg)
              .map(({ g, items }) => items ? (
                <li key="profissionais">
                  <details className="group">
                    <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <ScoreRow g={g} scale="avg" label={<>Profissionais <span className="text-xs text-muted">({items.length}) · ver cada um</span> <span className="inline-block text-accent transition-transform group-open:rotate-90">›</span></>} />
                    </summary>
                    <ul className="mt-2 flex flex-col gap-2 border-l-2 border-accent-soft pl-3">
                      {items.map((c) => <li key={c.label}><ScoreRow g={c} scale="avg" /></li>)}
                    </ul>
                  </details>
                </li>
              ) : <li key={g.label}><ScoreRow g={g} scale="avg" /></li>)}
            {!r.by_touchpoint.length && !r.professionals && <li className="text-sm text-muted">Sem respostas por ponto de contato no período. Elas chegam pela pesquisa enviada ao cliente (link da pesquisa).</li>}
          </ul>
          <p className="mt-3 text-xs text-muted">Os pontos avaliados (recepção, limpeza, profissional…) são ajustados em Configurações › Atendimento e agenda.</p>
        </Card>
      </div>

      {r.unanswered_detractors > 0 && (
        <Darkband action={<Link href={`/c/${slug}/nps/respostas?status=nps&retorno=sem`} className="font-semibold text-white hover:underline">Ver respostas</Link>}>
          <b>{r.unanswered_detractors}</b> {plural(r.unanswered_detractors, "resposta precisa", "respostas precisam")} de atenção — notas baixas ou comentários ainda sem retorno.
        </Darkband>
      )}

      {/* Daqui pra baixo: funcionalidades do NPS que já existiam e continuam disponíveis (avaliações no Google,
          comparação por canal), mas que não aparecem no protótipo
          desta tela — por isso ficam depois da faixa de alerta, sem disputar espaço com a parte que foi
          desenhada pra bater com o protótipo (cabeçalho → KPIs → Promotores/Neutros/Detratores → Evolução
          do NPS + Pontos de contato → faixa de alerta). */}
      {settings?.google_review_url ? (
        <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Avaliações no Google" note={`quem dá nota ${settings.review_min_score === 10 ? "10" : `${settings.review_min_score} a 10`} recebe o convite`}>
          {/* Duas taxas independentes (não um funil): convites sobre quem podia receber; cliques sobre os convites enviados. Só mostra a % quando a conta fecha (parte <= total). */}
          <ul className="flex flex-col gap-4">
            {[
              { label: "Convites enviados", part: r.google.asked, whole: r.google.eligible, of: "que podiam ser convidados" },
              { label: "Clicaram para avaliar", part: r.google.clicked, whole: r.google.asked, of: "dos convites enviados" },
            ].map((g) => {
              const ok = g.whole > 0 && g.part <= g.whole;
              return (
                <li key={g.label} className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
                    <span>{g.label}</span>
                    <span className="tabular-nums"><b>{formatInt(g.part)}</b> <span className="text-xs text-muted">de {formatInt(g.whole)} {g.of}{ok ? ` · ${Math.round((g.part / g.whole) * 100)}%` : ""}</span></span>
                  </div>
                  <div className="h-2 rounded-full bg-ground" role="img" aria-label={`${g.label}: ${g.part} de ${g.whole}`}>
                    {ok && <div className="h-2 rounded-full bg-accent" style={{ width: `${Math.max(2, Math.round((g.part / g.whole) * 100))}%` }} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
        {channelCard}
        </section>
      ) : (
        <p className="flex items-start gap-1.5 rounded-xl border border-dashed border-line bg-surface px-4 py-3 text-sm text-muted">
          <StarIcon />
          <span>Transforme notas altas em avaliações no Google: cadastre o link em{" "}
          <Link href={`/c/${slug}/configuracoes/atendimento`} className="text-accent hover:underline">Configurações › Atendimento e agenda</Link>.</span>
        </p>
      )}
      {!settings?.google_review_url && channelCard}
    </div>
  );
}

// scale "avg": barra e número vão de 0 a 10 (pontos de contato). scale "nps" (padrão): barra e número seguem
// a escala -100 a 100 do NPS (canais) — a mesma métrica, só muda a régua de leitura.
function ScoreRow({ g, label, scale = "nps" }: { g: NpsGroup; label?: React.ReactNode; scale?: "avg" | "nps" }) {
  const width = scale === "avg" ? Math.max(4, (g.avg / 10) * 100) : Math.max(4, (g.nps + 100) / 2);
  // Nota média em selo colorido (como no protótipo): ≥ 8 verde, ≥ 6 laranja, abaixo disso vermelho.
  const tone = g.avg >= 8 ? "bg-ok-soft text-ok" : g.avg >= 6 ? "bg-warn-soft text-warn" : "bg-bad-soft text-bad";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(80px,110px)_44px] items-center gap-3 text-sm">
      <span className="truncate" title={`${g.n} ${plural(g.n, "avaliação", "avaliações")}`}>{label ?? (scale === "nps" ? <>{g.label} <span className="text-xs text-muted">({g.n})</span></> : g.label)}</span>
      <div className="h-1.5 rounded-full bg-ground" aria-hidden>
        <div className="h-1.5 rounded-full bg-accent" style={{ width: `${width}%` }} />
      </div>
      {scale === "avg"
        ? <span className={`rounded-md px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums ${tone}`}>{Number(g.avg).toFixed(1).replace(".", ",")}</span>
        : <span className="whitespace-nowrap text-right font-mono text-xs tabular-nums">NPS {g.nps}</span>}
    </div>
  );
}

const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const fmtYmd = (ymd: string) => ymd.split("-").reverse().join("/");
// Rótulo de cada ponto: mês ("Set") quando a série é por mês; dia/mês ("14/09") quando é por dia ou semana.
const bucketLabel = (m: string, unit: string) => {
  const [, mo, d] = m.split("-");
  return unit === "month" ? MONTHS[Number(mo) - 1] : `${d}/${mo}`;
};

// Linha (não barras) com a bolinha final e o valor atual destacado — mesmo espírito do mini-gráfico do
// dashboard, mas resolvido com SVG simples porque o NPS pode ser negativo (o AreaChart de charts.tsx assume
// valores ≥ 0 e soma a série no rodapé, o que não faz sentido pra um índice -100..100). Os pontos são do
// período escolhido: por dia (até 31 dias), por semana (até ~3 meses) ou por mês (nps_report → series).
function NpsTrendChart({ trend, unit }: { trend: { m: string; nps: number; n: number }[]; unit: string }) {
  if (!trend.length) return <p className="flex h-[120px] items-center text-sm text-muted">Sem dados no período.</p>;
  const W = 600, H = 200, pad = 16;
  const values = trend.map((t) => t.nps);
  // Escala ajustada aos valores (com folga), pra variação de poucos pontos não virar uma linha reta.
  const min = Math.max(-100, Math.min(...values) - 10), max = Math.min(100, Math.max(...values) + 10);
  const x = (i: number) => (trend.length <= 1 ? W / 2 : (i / (trend.length - 1)) * (W - pad * 2) + pad);
  const y = (v: number) => H - pad - ((v - min) / (max - min || 1)) * (H - pad * 2);
  const points = trend.map((t, i) => `${x(i).toFixed(1)},${y(t.nps).toFixed(1)}`);
  const last = trend[trend.length - 1];
  // Com muitos pontos (30 dias), só alguns rótulos no rodapé pra não encavalar; o último é sempre o valor atual.
  const every = Math.ceil(trend.length / 7);
  // Eixo vertical: limites da escala (arredondados) e o zero, quando a série cruza a linha do zero.
  const frac = (v: number) => ((max - v) / (max - min || 1)) * 100;
  const zeroInside = min < 0 && max > 0;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-2">
        <div className="relative h-[200px] w-7 shrink-0 text-right text-[10px] tabular-nums text-muted" aria-hidden>
          <span className="absolute right-0 top-0">{Math.round(max)}</span>
          {zeroInside && <span className="absolute right-0 -translate-y-1/2" style={{ top: `${frac(0)}%` }}>0</span>}
          <span className="absolute bottom-0 right-0">{Math.round(min)}</span>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} className="h-[200px] min-w-0 flex-1 text-accent" preserveAspectRatio="none" role="img" aria-label={`Evolução do NPS no período: de ${values[0]} a ${last.nps}`}>
          {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="var(--color-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
          {zeroInside && <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="var(--color-muted)" strokeWidth="1" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
          <polyline points={points.join(" ")} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {trend.map((t, i) => (
            <circle key={t.m} cx={x(i)} cy={y(t.nps)} r={i === trend.length - 1 ? 4.5 : 3} fill="currentColor" opacity={i === trend.length - 1 ? 1 : 0.45}>
              <title>{`${bucketLabel(t.m, unit)}: NPS ${t.nps} (${t.n} respostas)`}</title>
            </circle>
          ))}
        </svg>
      </div>
      {/* Cada rótulo fica embaixo do seu ponto. Como no protótipo: o último rótulo é o valor atual. */}
      <div className="relative ml-9 h-4 text-[11px] text-muted">
        {trend.map((t, i) => {
          if (i !== trend.length - 1 && (trend.length - 1 - i) % every !== 0) return null;
          const left = (x(i) / W) * 100;
          const style = { left: `${left}%`, transform: `translateX(${left < 8 ? "0" : left > 92 ? "-100%" : "-50%"})` };
          return i === trend.length - 1
            ? <span key={t.m} style={style} className="absolute whitespace-nowrap font-semibold text-accent" title={bucketLabel(t.m, unit)}>{last.nps > 0 ? `+${last.nps}` : last.nps}</span>
            : <span key={t.m} style={style} className="absolute whitespace-nowrap">{bucketLabel(t.m, unit)}</span>;
        })}
      </div>
    </div>
  );
}
