import Link from "next/link";
import { notFound } from "next/navigation";
import { Bars, Card, Darkband, NoAccess, Notice, PageHeader, Pill, ghostButtonClass } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatInt, formatPct, formatRelative } from "@/lib/format";
import { daysAgoIso } from "@/lib/period";
import { questionTypeLabel } from "@/lib/survey-rules";
import { createClient } from "@/lib/supabase/server";

type Question = {
  id: string; type: string; text: string; answered: number; avg_score: number | null; nps: number | null;
  option_counts: Record<string, number> | null; texts: string[];
};
const STATUS_TONE: Record<string, "brand" | "ok" | "warn" | "muted"> = { rascunho: "brand", ativa: "ok", encerrada: "warn", arquivada: "muted" };
const STATUS_LABEL: Record<string, string> = { rascunho: "Rascunho", ativa: "Ativa", encerrada: "Encerrada", arquivada: "Arquivada" };

// Resultados por pergunta: número de respostas, percentual/distribuição, média ou NPS conforme o tipo, e as
// respostas abertas. Tudo calculado em survey_results() (banco) — a tela só formata, como o resto do projeto.
export default async function SurveyResultsPage({ params, searchParams }: PageProps<"/c/[slug]/nps/pesquisas/[id]/resultados">) {
  const { slug, id } = await params;
  const { aviso } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Pesquisas (NPS)" />;
  const supabase = await createClient();
  const weekAgo = daysAgoIso(6);
  const [{ data: survey }, { data: result }, { count: sent }, { data: last }, { count: semRetorno }, { count: novasEstaSemana }] = await Promise.all([
    supabase.from("surveys").select("name, mode, status").eq("id", id).eq("client_id", client.id).maybeSingle(),
    supabase.rpc("survey_results", { p_survey_id: id }),
    supabase.from("survey_invites").select("*", { count: "exact", head: true }).eq("survey_id", id),
    supabase.from("survey_responses").select("created_at, survey_invites:survey_invites!survey_responses_invite_id_fkey(channel)").eq("survey_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("survey_responses").select("*", { count: "exact", head: true }).eq("survey_id", id).is("reply_text", null),
    supabase.from("survey_responses").select("*", { count: "exact", head: true }).eq("survey_id", id).gte("created_at", weekAgo),
  ]);
  if (!survey) notFound();
  const r = result as { responses: number; questions: Question[] } | null;
  const npsQuestion = r?.questions.find((q) => q.type === "nps") ?? null;
  const { data: npsAnswers } = npsQuestion
    ? await supabase.from("survey_answers").select("value, created_at").eq("question_id", npsQuestion.id)
    : { data: [] as { value: { score?: number }; created_at: string }[] };
  const histogram = Array(11).fill(0) as number[];
  for (const a of npsAnswers ?? []) { const s = a.value?.score; if (s !== undefined && s >= 0 && s <= 10) histogram[s]++; }
  const distRows = [10, 9, 8, 7, 6, 5].map((n) => ({ n: String(n), v: histogram[n] }));
  distRows.push({ n: "≤4", v: histogram[0] + histogram[1] + histogram[2] + histogram[3] + histogram[4] });
  const distTone = (n: string) => (n === "≤4" ? 4 : Number(n)) >= 9 ? "var(--color-ok)" : (n === "≤4" ? 4 : Number(n)) >= 7 ? "var(--color-warn)" : "var(--color-bad)";
  // NPS do mês corrente das respostas dessa pesquisa vs. mês anterior (mesmo cálculo de promotores-detratores
  // do nps_report, só que calculado aqui em cima das respostas já carregadas — não cabe um RPC só pra isso).
  const npsOf = (rows: { value: { score?: number } }[]) => {
    const scores = rows.map((a) => a.value?.score).filter((s): s is number => s !== undefined);
    if (!scores.length) return null;
    const prom = scores.filter((s) => s >= 9).length, det = scores.filter((s) => s <= 6).length;
    return Math.round((100 * (prom - det)) / scores.length);
  };
  const monthAgo = Date.parse(daysAgoIso(30)), twoMonthsAgo = Date.parse(daysAgoIso(60));
  const npsNow = npsOf((npsAnswers ?? []).filter((a) => Date.parse(a.created_at) >= monthAgo));
  const npsPrev = npsOf((npsAnswers ?? []).filter((a) => Date.parse(a.created_at) < monthAgo && Date.parse(a.created_at) >= twoMonthsAgo));
  const lastInvite = (last as unknown as { survey_invites: { channel: string } | null } | null)?.survey_invites ?? null;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        crumbs={[{ label: "Pesquisas", href: `/c/${slug}/nps/pesquisas` }, { label: "Resultados" }]}
        title={survey.name}
        pill={<Pill tone={STATUS_TONE[survey.status]}>{STATUS_LABEL[survey.status]}</Pill>}
        actions={
          <div className="flex items-center gap-2">
            <Link href={`/c/${slug}/nps/pesquisas/${id}/compartilhar`} className={ghostButtonClass}>Compartilhar</Link>
            <Link href={`/c/${slug}/nps/respostas`} className={ghostButtonClass}>Ver respostas individuais</Link>
            <a href={`/c/${slug}/nps/pesquisas/${id}/exportar`} className="rounded-lg bg-ink px-3 py-1.5 text-sm font-medium text-white hover:bg-black">Exportar CSV</a>
          </div>
        }
      />
      <Notice message={aviso} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-4">
          <span className="text-sm text-muted">Respostas</span>
          <div className="flex items-baseline gap-2">
            <span className="font-display text-3xl font-bold tabular-nums">{formatInt(r?.responses ?? 0)}</span>
            {!!novasEstaSemana && <span className="rounded-full bg-ok-soft px-1.5 py-0.5 text-xs font-medium text-ok">▲ {novasEstaSemana} esta semana</span>}
          </div>
        </div>
        {survey.mode === "identificada" && (
          <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-4">
            <span className="text-sm text-muted">Taxa de resposta</span>
            <span className="font-display text-3xl font-bold tabular-nums">{formatPct(r?.responses ?? 0, sent ?? 0)}</span>
            <span className="text-xs text-muted">de {formatInt(sent ?? 0)} enviados</span>
          </div>
        )}
        {npsQuestion && (
          <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-4">
            <span className="text-sm text-muted">NPS desta pesquisa</span>
            <div className="flex items-baseline gap-2">
              <span className="font-display text-3xl font-bold tabular-nums">{npsQuestion.nps ?? "—"}</span>
              {npsNow !== null && npsPrev !== null && (
                <span className={`rounded-full px-1.5 py-0.5 text-xs font-medium ${npsNow - npsPrev >= 0 ? "bg-ok-soft text-ok" : "bg-bad-soft text-bad"}`}>
                  {npsNow - npsPrev >= 0 ? "▲" : "▼"} {Math.abs(npsNow - npsPrev)} pts vs. mês anterior
                </span>
              )}
            </div>
          </div>
        )}
        <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-4">
          <span className="text-sm text-muted">Última resposta</span>
          <span className="font-display text-3xl font-bold tabular-nums">{last ? formatRelative(last.created_at) : "—"}</span>
          {lastInvite?.channel && <span className="text-xs text-muted">via {CHANNEL_LABEL[lastInvite.channel] ?? lastInvite.channel}</span>}
        </div>
      </div>

      {npsQuestion && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title="Distribuição das notas (0–10)" note={`${formatInt(npsQuestion.answered)} respostas`}>
            <Bars rows={distRows.map((d) => ({ label: d.n, value: d.v, color: distTone(d.n) }))} />
            <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3 text-center">
              <div><span className="block text-xs text-muted">Promotores (9–10)</span><span className="font-display text-lg font-bold text-ok">{formatPct(histogram[9] + histogram[10], npsQuestion.answered)}</span></div>
              <div><span className="block text-xs text-muted">Neutros (7–8)</span><span className="font-display text-lg font-bold text-warn">{formatPct(histogram[7] + histogram[8], npsQuestion.answered)}</span></div>
              <div><span className="block text-xs text-muted">Detratores (0–6)</span><span className="font-display text-lg font-bold text-bad">{formatPct(histogram.slice(0, 7).reduce((a, b) => a + b, 0), npsQuestion.answered)}</span></div>
            </div>
          </Card>
          {(() => {
            const other = (r?.questions ?? []).find((q) => q.id !== npsQuestion.id && (q.type === "escolha_unica" || q.type === "multipla_escolha" || q.type === "sim_nao"));
            if (!other) return <div />;
            return (
              <Card title={other.text} note={`${questionTypeLabel(other.type)} · ${formatInt(other.answered)} resposta(s)`}>
                {Object.keys(other.option_counts ?? {}).length ? (
                  <Bars
                    rows={Object.entries(other.option_counts ?? {}).sort((a, b) => b[1] - a[1]).map(([opt, n]) => ({
                      label: opt === "true" ? "Sim" : opt === "false" ? "Não" : opt, value: n,
                    }))}
                    format={(n) => formatPct(n, other.answered)}
                  />
                ) : <p className="text-sm text-muted">Sem respostas ainda.</p>}
              </Card>
            );
          })()}
        </div>
      )}

      {/* No protótipo, as demais perguntas (incluindo as abertas) ficam acima da faixa de alerta — a faixa é
          sempre o último elemento da tela. */}
      <div className="flex flex-col gap-4">
        {(r?.questions ?? []).filter((q) => q.id !== npsQuestion?.id).map((q) => (
          <Card key={q.id} title={q.text} note={`${questionTypeLabel(q.type)} · ${formatInt(q.answered)} resposta(s)`}>
            {q.type === "escala_1_5" && (
              <p className="font-display text-3xl font-bold">{q.avg_score ?? "—"}<span className="ml-2 text-sm font-normal text-muted">média de 1 a 5</span></p>
            )}
            {(q.type === "escolha_unica" || q.type === "multipla_escolha" || q.type === "sim_nao") && (
              Object.keys(q.option_counts ?? {}).length ? (
                <Bars
                  rows={Object.entries(q.option_counts ?? {}).sort((a, b) => b[1] - a[1]).map(([opt, n]) => ({
                    label: opt === "true" ? "Sim" : opt === "false" ? "Não" : opt, value: n,
                  }))}
                  format={(n) => `${formatInt(n)} (${formatPct(n, q.answered)})`}
                />
              ) : <p className="text-sm text-muted">Sem respostas ainda.</p>
            )}
            {q.type === "texto_aberto" && (
              <ul className="flex flex-col gap-2 divide-y divide-line">
                {q.texts.length ? q.texts.map((t, i) => <li key={i} className="pt-2 text-sm first:pt-0">“{t}”</li>) : <p className="text-sm text-muted">Sem respostas ainda.</p>}
              </ul>
            )}
          </Card>
        ))}
        {!(r?.questions ?? []).length && <p className="text-sm text-muted">Esta pesquisa ainda não tem perguntas.</p>}
      </div>

      {!!semRetorno && !!r?.responses && (
        <Darkband action={<Link href={`/c/${slug}/nps/respostas?status=sem_retorno`} className="font-semibold text-white hover:underline">Ver respostas →</Link>}>
          <b>{semRetorno}</b> resposta(s) com nota ≤6 ainda sem retorno. Abra a conversa com o contato direto pela Naya para fechar o loop.
        </Darkband>
      )}
    </div>
  );
}
