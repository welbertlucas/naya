import type React from "react";
import Link from "next/link";
import { NpsReply } from "@/components/nps-reply";
import { PeriodFilter } from "@/components/period-filter";
import { Card, CheckIcon, Darkband, NoAccess, Notice, PageHeader, Pill, StarIcon } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay, formatInt } from "@/lib/format";
import { type NpsGroup, npsReport } from "@/lib/metrics";
import { npsCategory, suggestedReply } from "@/lib/nps";
import { NPS_PERIODS, npsPeriod } from "@/lib/period";
import { createClient } from "@/lib/supabase/server";

// Satisfação (NPS), no desenho do Motriz. Os números vêm da função nps_report do banco. A navegação entre
// Visão geral/Pesquisas/Respostas mora no submenu da sidebar (client-nav.tsx); aqui só o conteúdo da Visão geral.
const CAT = {
  promotor: { label: "Promotor", plural: "Promotores", className: "bg-ok-soft text-ok" },
  passivo: { label: "Passivo", plural: "Passivos", className: "bg-warn-soft text-warn" },
  detrator: { label: "Detrator", plural: "Detratores", className: "bg-bad-soft text-bad" },
};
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
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Satisfação (NPS)" />;
  const supabase = await createClient();
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const period = npsPeriod(str(periodo), { de: str(de), ate: str(ate) });
  const { from, to } = period;
  const qs = period.key === "custom" ? `periodo=custom&de=${period.de}&ate=${period.ate}` : `periodo=${period.key}`;
  // Período anterior (mesmo tamanho, logo antes de "from") só pra mostrar a variação do NPS — igual à
  // comparação de período já usada no painel principal (panel_compare).
  const prevFrom = new Date(Date.parse(from) - (Date.parse(to) - Date.parse(from))).toISOString();

  const [r, prev, { data: rows }, { data: settings }, { data: me }, { count: activeSurveys }] = await Promise.all([
    npsReport(client.id, from, to),
    npsReport(client.id, prevFrom, from),
    supabase.from("nps_responses")
      .select("id, score, comment, channel, created_at, contact_id, conversation_id, reply_text, reply_channel, replied_at, replied_by_name, contacts:contacts!nps_responses_contact_id_fkey(name, phone, email, opted_out_at), professionals:professionals!nps_responses_professional_id_fkey(name)")
      .eq("client_id", client.id).gte("created_at", from).lt("created_at", to).order("created_at", { ascending: false }).limit(30),
    supabase.from("client_settings").select("google_review_url, review_min_score").eq("client_id", client.id).maybeSingle(),
    supabase.rpc("my_name", { target: client.id }),
    // Ponte pra área de Pesquisas (surveys personalizadas): um atalho na própria Visão geral, não um dado do NPS tradicional.
    supabase.from("surveys").select("*", { count: "exact", head: true }).eq("client_id", client.id).eq("status", "ativa"),
  ]);
  const count = { promotor: r.promoters, passivo: r.passives, detrator: r.detractors };
  const share = { promotor: r.promoters_rate, passivo: r.passives_rate, detrator: r.detractors_rate };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader eyebrow={client.name} title="Satisfação (NPS) — Visão geral">
        <PeriodFilter base={`/c/${slug}/nps`} options={NPS_PERIODS} current={period.key} de={period.de} ate={period.ate} />
      </PageHeader>
      <Notice message={aviso} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-4">
          <span className="text-sm text-muted">NPS atual</span>
          <div className="flex items-baseline gap-2">
            <span className="font-display text-3xl font-bold tabular-nums">{r.nps === null ? "—" : r.nps > 0 ? `+${r.nps}` : r.nps}</span>
            {r.nps !== null && prev.nps !== null && (
              <span className={`text-xs font-semibold ${r.nps - prev.nps >= 0 ? "text-ok" : "text-bad"}`}>
                {r.nps - prev.nps >= 0 ? "▲" : "▼"} {Math.abs(r.nps - prev.nps)} pts
              </span>
            )}
          </div>
          {zone(r.nps) ? <Pill tone={zone(r.nps)!.tone}>Zona de {zone(r.nps)!.label}</Pill> : <span className="text-xs text-muted">Sem dados</span>}
        </div>
        <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-4">
          <span className="text-sm text-muted">Total de respostas</span>
          <div className="font-display text-3xl font-bold tabular-nums">{formatInt(r.responses)}</div>
          <span className="text-xs text-muted">de {formatInt(r.sent)} pesquisas enviadas</span>
        </div>
        <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-4">
          <span className="text-sm text-muted">Taxa de resposta</span>
          <div className="flex items-baseline gap-2">
            <span className="font-display text-3xl font-bold tabular-nums">{pct(r.response_rate)}</span>
            {r.response_rate !== null && prev.response_rate !== null && (
              <span className={`text-xs font-semibold ${r.response_rate - prev.response_rate >= 0 ? "text-ok" : "text-bad"}`}>
                {r.response_rate - prev.response_rate >= 0 ? "▲" : "▼"} {Math.abs(Math.round((r.response_rate - prev.response_rate) * 1000) / 10)} pp
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-4">
          <span className="text-sm text-muted">Pesquisas ativas</span>
          <div className="font-display text-3xl font-bold tabular-nums">{formatInt(activeSurveys ?? 0)}</div>
          <Link href={`/c/${slug}/nps/pesquisas?status=ativa`} className="text-xs text-accent hover:underline">Ver todas →</Link>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {([
          { key: "promotor", label: "Promotores", tone: "text-ok" },
          { key: "passivo", label: "Neutros", tone: "text-warn" },
          { key: "detrator", label: "Detratores", tone: "text-bad" },
        ] as const).map((c) => (
          <div key={c.key} className="rounded-xl border border-line bg-surface p-4">
            <span className="text-sm text-muted">{c.label}</span>
            <div className={`mt-1 font-display text-3xl font-bold tabular-nums ${c.tone}`}>{pct(share[c.key])}</div>
            <span className="text-xs text-muted">{formatInt(count[c.key])} respostas</span>
          </div>
        ))}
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
          <p className="mt-3 text-xs text-muted">Os pontos avaliados (recepção, limpeza, profissional…) são ajustados em Configurações → Atendimento e agenda.</p>
        </Card>
      </div>

      {r.unanswered_detractors > 0 && (
        <Darkband action={<a href="#ultimas-avaliacoes" className="font-semibold text-white hover:underline">Ver respostas →</a>}>
          <b>{r.unanswered_detractors}</b> resposta(s) precisam de atenção — notas baixas ou comentários ainda sem retorno.
        </Darkband>
      )}

      {/* Daqui pra baixo: funcionalidades do NPS que já existiam e continuam disponíveis (avaliações no Google,
          comparação por canal, fila de avaliações recentes pra responder), mas que não aparecem no protótipo
          desta tela — por isso ficam depois da faixa de alerta, sem disputar espaço com a parte que foi
          desenhada pra bater com o protótipo (cabeçalho → KPIs → Promotores/Neutros/Detratores → Evolução
          do NPS + Pontos de contato → faixa de alerta). */}
      {settings?.google_review_url ? (
        <section className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface p-4 lg:grid-cols-4">
          <div className="col-span-2 flex flex-col gap-1 lg:col-span-1">
            <span className="flex items-center gap-1.5 text-sm font-semibold"><StarIcon /> Avaliações no Google</span>
            <span className="text-xs text-muted">quem dá nota {settings.review_min_score === 10 ? "10" : `${settings.review_min_score} a 10`} recebe o convite para avaliar</span>
          </div>
          <div><span className="text-xs text-muted">Podiam ser convidados</span><div className="font-display text-2xl font-bold tabular-nums">{formatInt(r.google.eligible)}</div></div>
          <div><span className="text-xs text-muted">Convites enviados</span><div className="font-display text-2xl font-bold tabular-nums">{formatInt(r.google.asked)}</div></div>
          <div><span className="text-xs text-muted">Clicaram para avaliar</span><div className="font-display text-2xl font-bold tabular-nums">{formatInt(r.google.clicked)}</div></div>
        </section>
      ) : (
        <p className="flex items-start gap-1.5 rounded-xl border border-dashed border-line bg-surface px-4 py-3 text-sm text-muted">
          <StarIcon />
          <span>Transforme notas altas em avaliações no Google: cadastre o link em{" "}
          <Link href={`/c/${slug}/configuracoes/atendimento`} className="text-accent hover:underline">Configurações → Atendimento e agenda</Link>.</span>
        </p>
      )}
      <Card title="Por canal">
        <ul className="flex flex-col gap-2.5">
          {r.by_channel.map((g) => <li key={g.label}><ScoreRow g={{ ...g, label: CHANNEL_LABEL[g.label] ?? "Outro" }} /></li>)}
          {r.by_channel.length === 0 && <li className="text-sm text-muted">Sem dados no período.</li>}
        </ul>
      </Card>
      <Card id="ultimas-avaliacoes" title="Últimas avaliações" note={r.unanswered_detractors ? `${r.unanswered_detractors} detrator(es) sem resposta` : "responda quem avaliou"}>
        <ul className="flex flex-col divide-y divide-line">
          {(rows ?? []).map((row) => {
            const c = CAT[npsCategory(row.score)];
            const contact = row.contacts as unknown as { name: string | null; phone: string | null; email: string | null; opted_out_at: string | null } | null;
            const pro = (row.professionals as unknown as { name: string } | null)?.name;
            return (
              <li key={row.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <Link href={`/c/${slug}/contatos/${row.contact_id}`} className="font-medium hover:underline">{contact?.name ?? "Cliente"}</Link>
                  <span className="text-xs text-muted"> · {CHANNEL_LABEL[row.channel ?? ""] ?? "outro canal"}{pro ? ` · ${pro}` : ""} · {formatDay(row.created_at)}</span>
                  {row.comment && <p className="text-sm text-muted">“{row.comment}”</p>}
                  <div className="mt-2">
                    {row.replied_at ? (
                      <p className="flex items-start gap-1.5 rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">
                        <span className="mt-0.5 shrink-0"><CheckIcon size={12} /></span>
                        <span>
                          Respondido por {row.replied_by_name ?? "equipe"} {row.reply_channel === "email" ? "por e-mail" : row.reply_channel === "whatsapp_manual" ? "pelo WhatsApp" : "pelo canal da conversa"} em {formatDay(row.replied_at)}
                          {row.reply_text && <span className="mt-0.5 block text-muted">“{row.reply_text}”</span>}
                        </span>
                      </p>
                    ) : (
                      <NpsReply
                        slug={slug}
                        surveyId={row.id}
                        back={`nps?${qs}`}
                        suggestion={suggestedReply({ score: row.score, name: contact?.name ?? null, company: client.name, attendant: (me as string | null) ?? null })}
                        hasConversation={!!row.conversation_id}
                        email={contact?.email ?? null}
                        company={client.name}
                        optOut={!!contact?.opted_out_at}
                      />
                    )}
                  </div>
                </div>
                <span className={`self-start rounded-full px-2.5 py-0.5 text-xs font-medium ${c.className}`}>{row.score} · {c.label}</span>
              </li>
            );
          })}
          {(rows ?? []).length === 0 && <li className="py-3 text-sm text-muted">Nenhuma avaliação no período.</li>}
        </ul>
      </Card>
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
      <span className="truncate" title={`${g.n} avaliação(ões)`}>{label ?? (scale === "nps" ? <>{g.label} <span className="text-xs text-muted">({g.n})</span></> : g.label)}</span>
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
  const W = 600, H = 150, pad = 16;
  const values = trend.map((t) => t.nps);
  // Escala ajustada aos valores (com folga), pra variação de poucos pontos não virar uma linha reta.
  const min = Math.min(...values) - 10, max = Math.max(...values) + 10;
  const x = (i: number) => (trend.length <= 1 ? W / 2 : (i / (trend.length - 1)) * (W - pad * 2) + pad);
  const y = (v: number) => H - pad - ((v - min) / (max - min || 1)) * (H - pad * 2);
  const points = trend.map((t, i) => `${x(i).toFixed(1)},${y(t.nps).toFixed(1)}`);
  const last = trend[trend.length - 1];
  // Com muitos pontos (30 dias), só alguns rótulos no rodapé pra não encavalar; o último é sempre o valor atual.
  const every = Math.ceil(trend.length / 7);
  return (
    <div className="flex flex-col gap-1.5">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-[150px] w-full text-accent" preserveAspectRatio="none" role="img" aria-label="Evolução do NPS no período">
        {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="var(--color-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
        <polyline points={points.join(" ")} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {trend.map((t, i) => (
          <circle key={t.m} cx={x(i)} cy={y(t.nps)} r={i === trend.length - 1 ? 4.5 : 3} fill="currentColor" opacity={i === trend.length - 1 ? 1 : 0.45}>
            <title>{`${bucketLabel(t.m, unit)}: NPS ${t.nps} (${t.n} respostas)`}</title>
          </circle>
        ))}
      </svg>
      {/* Cada rótulo fica embaixo do seu ponto. Como no protótipo: o último rótulo é o valor atual. */}
      <div className="relative h-4 text-[11px] text-muted">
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
