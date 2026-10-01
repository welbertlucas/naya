import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, NoAccess, Notice } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatInt } from "@/lib/format";
import { questionTypeLabel } from "@/lib/survey-rules";
import { createClient } from "@/lib/supabase/server";

type Question = {
  id: string; type: string; text: string; answered: number; avg_score: number | null; nps: number | null;
  option_counts: Record<string, number> | null; texts: string[];
};

// Resultados por pergunta: número de respostas, percentual/distribuição, média ou NPS conforme o tipo, e as
// respostas abertas. Tudo calculado em survey_results() (banco) — a tela só formata, como o resto do projeto.
export default async function SurveyResultsPage({ params, searchParams }: PageProps<"/c/[slug]/nps/pesquisas/[id]/resultados">) {
  const { slug, id } = await params;
  const { aviso } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Pesquisas (NPS)" />;
  const supabase = await createClient();
  const [{ data: survey }, { data: result }] = await Promise.all([
    supabase.from("surveys").select("name").eq("id", id).eq("client_id", client.id).maybeSingle(),
    supabase.rpc("survey_results", { p_survey_id: id }),
  ]);
  if (!survey) notFound();
  const r = result as { responses: number; questions: Question[] } | null;

  return (
    <div className="flex flex-col gap-5">
      <nav className="flex gap-2 text-sm">
        <Link href={`/c/${slug}/nps`} className="rounded-lg px-3 py-1.5 hover:bg-ground">NPS</Link>
        <Link href={`/c/${slug}/nps/pesquisas`} className="rounded-lg bg-ink px-3 py-1.5 font-medium text-white">Pesquisas</Link>
      </nav>
      <Notice message={aviso} />
      <div className="flex flex-col">
        <Link href={`/c/${slug}/nps/pesquisas/${id}/editar`} className="text-xs text-muted hover:text-accent">← Voltar para a pesquisa</Link>
        <h2 className="font-display text-xl font-semibold">Resultados: {survey.name}</h2>
        <p className="text-sm text-muted">{formatInt(r?.responses ?? 0)} resposta(s) no total</p>
      </div>
      <div className="flex flex-col gap-4">
        {(r?.questions ?? []).map((q) => (
          <Card key={q.id} title={q.text} note={`${questionTypeLabel(q.type)} · ${formatInt(q.answered)} resposta(s)`}>
            {q.type === "nps" && (
              <p className="font-display text-3xl font-bold">{q.nps ?? "—"}<span className="ml-2 text-sm font-normal text-muted">NPS</span></p>
            )}
            {q.type === "escala_1_5" && (
              <p className="font-display text-3xl font-bold">{q.avg_score ?? "—"}<span className="ml-2 text-sm font-normal text-muted">média de 1 a 5</span></p>
            )}
            {(q.type === "escolha_unica" || q.type === "multipla_escolha" || q.type === "sim_nao") && (
              <ul className="flex flex-col gap-2">
                {Object.entries(q.option_counts ?? {}).sort((a, b) => b[1] - a[1]).map(([opt, n]) => {
                  const pct = q.answered ? Math.round((n / q.answered) * 100) : 0;
                  const label = opt === "true" ? "Sim" : opt === "false" ? "Não" : opt;
                  return (
                    <li key={opt} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between text-sm"><span>{label}</span><span className="text-muted">{formatInt(n)} ({pct}%)</span></div>
                      <div className="h-2 rounded-full bg-ground"><div className="h-2 rounded-full bg-accent" style={{ width: `${pct}%` }} /></div>
                    </li>
                  );
                })}
                {!Object.keys(q.option_counts ?? {}).length && <p className="text-sm text-muted">Sem respostas ainda.</p>}
              </ul>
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
    </div>
  );
}
