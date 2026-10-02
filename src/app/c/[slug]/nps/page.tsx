import type React from "react";
import { ExportButton } from "@/components/export-button";
import Link from "next/link";
import { NpsReply } from "@/components/nps-reply";
import { Card, CheckIcon, Darkband, NoAccess, Notice, PageHeader, Pill, StarIcon } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay, formatInt } from "@/lib/format";
import { type NpsGroup, npsReport } from "@/lib/metrics";
import { npsCategory, suggestedReply } from "@/lib/nps";
import { dayStart } from "@/lib/period";
import { createClient } from "@/lib/supabase/server";

// Satisfação (NPS), no desenho do Motriz. Os números vêm da função nps_report do banco.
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
const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

export default async function NpsPage({ params, searchParams }: PageProps<"/c/[slug]/nps">) {
  const { slug } = await params;
  const { dias, aviso } = await searchParams;
  const days = [30, 90, 365].includes(Number(dias)) ? Number(dias) : 90;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Satisfação (NPS)" />;
  const supabase = await createClient();
  const now = new Date();
  const from = dayStart(now, -(days - 1)).toISOString();
  const to = dayStart(now, 1).toISOString();
  // Período anterior (mesmo tamanho, logo antes de "from") só pra mostrar a variação do NPS — igual à
  // comparação de período já usada no painel principal (panel_compare).
  const prevFrom = dayStart(now, -(2 * days - 1)).toISOString();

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
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Satisfação (NPS)">
        <nav className="inline-flex overflow-hidden rounded-lg border border-line bg-surface text-sm" aria-label="Período">
          {[30, 90, 365].map((d) => (
            <Link key={d} href={`/c/${slug}/nps?dias=${d}`} aria-current={d === days ? "page" : undefined} className={`px-3 py-1.5 ${d === days ? "bg-ink text-white" : "hover:bg-ground"}`}>
              {d === 365 ? "12 meses" : `${d} dias`}
            </Link>
          ))}
        </nav>
        <ExportButton href={`/c/${slug}/exportar?tipo=satisfacao&dias=${days}`} />
      </PageHeader>
      <nav className="flex gap-2 text-sm">
        <Link href={`/c/${slug}/nps`} className="rounded-lg bg-ink px-3 py-1.5 font-medium text-white">Visão geral</Link>
        <Link href={`/c/${slug}/nps/pesquisas`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Pesquisas</Link>
        <Link href={`/c/${slug}/nps/respostas`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Respostas</Link>
      </nav>
      <Notice message={aviso} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-5">
          <span className="text-sm text-muted">NPS atual</span>
          <div className="flex items-baseline gap-2">
            <span className="font-display text-4xl font-bold tabular-nums text-[#6C5CE0]">{r.nps ?? "—"}</span>
            {r.nps !== null && prev.nps !== null && (
              <span className={`text-xs font-semibold ${r.nps - prev.nps >= 0 ? "text-ok" : "text-bad"}`}>
                {r.nps - prev.nps >= 0 ? "▲" : "▼"} {Math.abs(r.nps - prev.nps)} pts
              </span>
            )}
          </div>
          {zone(r.nps) ? <Pill tone={zone(r.nps)!.tone}>Zona de {zone(r.nps)!.label}</Pill> : <span className="text-xs text-muted">Sem dados</span>}
        </div>
        <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-5">
          <span className="text-sm text-muted">Total de respostas</span>
          <div className="font-display text-3xl font-bold tabular-nums">{formatInt(r.responses)}</div>
          <span className="text-xs text-muted">de {formatInt(r.sent)} pesquisas enviadas</span>
        </div>
        <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-5">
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
        <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-5">
          <span className="text-sm text-muted">Pesquisas ativas</span>
          <div className="font-display text-3xl font-bold tabular-nums">{formatInt(activeSurveys ?? 0)}</div>
          <Link href={`/c/${slug}/nps/pesquisas?status=ativa`} className="text-xs text-[#6C5CE0] hover:underline">Ver todas →</Link>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {([
          { key: "promotor", label: "Promotores", tone: "text-ok" },
          { key: "passivo", label: "Neutros", tone: "text-warn" },
          { key: "detrator", label: "Detratores", tone: "text-bad" },
        ] as const).map((c) => (
          <div key={c.key} className="rounded-xl border border-line bg-surface p-5">
            <span className="text-sm text-muted">{c.label}</span>
            <div className={`mt-1 font-display text-3xl font-bold tabular-nums ${c.tone}`}>{pct(share[c.key])}</div>
            <span className="text-xs text-muted">{formatInt(count[c.key])} respostas</span>
          </div>
        ))}
      </section>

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

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Evolução do NPS" note="últimos meses">
          <div className="flex items-end gap-2" style={{ height: 120 }}>
            {r.trend.map((t) => (
              <div key={t.m} className="flex flex-1 flex-col items-center gap-1">
                <span className="font-mono text-xs">{t.nps}</span>
                {/* Altura em % só funciona com um pai de altura definida — por isso o wrapper fixo aqui
                    (sem ele, a barra fica com altura zero mesmo com dado real, como só apareceu agora
                    que existe NPS de verdade pra desenhar). */}
                <div className="flex w-full items-end" style={{ height: 88 }}>
                  <div className="w-full rounded-t bg-[#6C5CE0]" style={{ height: `${Math.max(6, (t.nps + 100) / 2)}%` }} title={`${t.n} respostas`} />
                </div>
                <span className="text-[11px] text-muted">{t.m.split("-").reverse().join("/")}</span>
              </div>
            ))}
            {r.trend.length === 0 && <span className="text-sm text-muted">Sem dados no período.</span>}
          </div>
        </Card>
        <Card title="Pontos de contato" note="nota média e NPS de cada parte do atendimento">
          <ul className="flex flex-col gap-2.5">
            {[...r.by_touchpoint.map((g) => ({ g, items: null as NpsGroup[] | null })), ...(r.professionals ? [{ g: r.professionals as NpsGroup, items: r.professionals.items }] : [])]
              .sort((a, b) => b.g.nps - a.g.nps)
              .map(({ g, items }) => items ? (
                <li key="profissionais">
                  <details className="group">
                    <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <ScoreRow g={g} label={<>Profissionais <span className="text-xs text-muted">({items.length}) · ver cada um</span> <span className="inline-block text-accent transition-transform group-open:rotate-90">›</span></>} />
                    </summary>
                    <ul className="mt-2 flex flex-col gap-2 border-l-2 border-accent-soft pl-3">
                      {items.map((c) => <li key={c.label}><ScoreRow g={c} /></li>)}
                    </ul>
                  </details>
                </li>
              ) : <li key={g.label}><ScoreRow g={g} /></li>)}
            {!r.by_touchpoint.length && !r.professionals && <li className="text-sm text-muted">Sem respostas por ponto de contato no período. Elas chegam pela pesquisa enviada ao cliente (link da pesquisa).</li>}
          </ul>
          <p className="mt-3 text-xs text-muted">Os pontos avaliados (recepção, limpeza, profissional…) são ajustados em Configurações → Atendimento e agenda.</p>
        </Card>
        <Card title="Por canal" className="xl:col-span-2">
          <ul className="flex flex-col gap-2.5">
            {r.by_channel.map((g) => <li key={g.label}><ScoreRow g={{ ...g, label: CHANNEL_LABEL[g.label] ?? "Outro" }} /></li>)}
            {r.by_channel.length === 0 && <li className="text-sm text-muted">Sem dados no período.</li>}
          </ul>
        </Card>
      </div>

      {r.unanswered_detractors > 0 && (
        <Darkband action={<a href="#ultimas-avaliacoes" className="font-semibold text-white hover:underline">Ver respostas →</a>}>
          <b>{r.unanswered_detractors}</b> resposta(s) precisam de atenção — notas baixas ou comentários ainda sem retorno.
        </Darkband>
      )}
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
                        back={`nps?dias=${days}`}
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

function ScoreRow({ g, label }: { g: NpsGroup; label?: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_90px_auto] items-center gap-3 text-sm">
      <span className="truncate">{label ?? <>{g.label} <span className="text-xs text-muted">({g.n})</span></>}</span>
      <div className="h-2.5 rounded bg-ground" aria-hidden>
        <div className="h-2.5 rounded bg-[#6C5CE0]" style={{ width: `${Math.max(4, (g.nps + 100) / 2)}%` }} />
      </div>
      <span className="whitespace-nowrap text-right font-mono text-xs tabular-nums">média {Number(g.avg).toFixed(1).replace(".", ",")} · NPS {g.nps}</span>
    </div>
  );
}
