import Link from "next/link";
import { redirect } from "next/navigation";
import { Avatar, Empty, NoAccess, Notice, PageHeader, Pill, SearchIcon } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatRelative } from "@/lib/format";
import { NpsTradicional, NPS_RETORNO } from "./nps-tradicional";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

type Row = {
  id: string; survey_id: string; survey_name: string; mode: string;
  created_at: string; conversation_id: string | null;
  reply_text: string | null; reply_channel: string | null; replied_at: string | null; replied_by_name: string | null;
  contact_id: string | null; contact_name: string | null; contact_phone: string | null; opted_out: boolean;
  answered_count: number; score: number | null; score_type: string | null; comment: string | null;
};
const CAT_CLASS = (score: number, type: string | null) => {
  if (type !== "nps") return "bg-ground text-muted";
  return score >= 9 ? "bg-ok-soft text-ok" : score >= 7 ? "bg-warn-soft text-warn" : "bg-bad-soft text-bad";
};
const PAGE_SIZE = 25;
const TABS = [
  { key: "todas", label: "Pesquisas" },
  { key: "nps", label: "NPS" },
  { key: "baixa", label: "Nota ≤6" },
  { key: "identificada", label: "Identificadas" },
  { key: "anonima", label: "Anônimas" },
  { key: "sem_retorno", label: "Sem retorno" },
  { key: "respondida", label: "Respondidas" },
];
// Filtro extra (sem aba própria): vem da faixa "nota ≤6 sem retorno" de Resultados.
const EXTRA = { key: "sem_retorno_baixa", label: "Nota ≤6 sem retorno" };
// Precisa de retorno: nota baixa (detrator no NPS, 1–2 na escala de 1 a 5), identificada e ainda sem resposta da equipe.
const lowScore = (r: Row) => r.score !== null && (r.score_type === "escala_1_5" ? r.score <= 2 : r.score <= 6);
const needsReturn = (r: Row) => r.mode !== "anonima" && !r.replied_at && lowScore(r);
// Qualquer resposta identificada sem retorno pode ser respondida (inclusive nota alta); só a de nota baixa fica em vermelho.
const canReply = (r: Row) => r.mode !== "anonima" && !r.replied_at;

// Respostas: caixa de leitura/análise de todas as respostas de todas as pesquisas personalizadas do cliente
// (survey_responses_feed() no banco) — NÃO é uma central de atendimento. O objetivo aqui é analisar o
// feedback e, quando fizer sentido, levar pra conversa existente do contato (coluna "Loop" → /conversas?c=...,
// o mesmo deep-link já usado em Contatos e Agenda). Responder de fato acontece em Conversas ou no atalho
// rápido da tela de detalhe; esta lista nunca grava mensagem nem abre um chat próprio.
export default async function SurveyResponsesPage({ params, searchParams }: PageProps<"/c/[slug]/nps/respostas">) {
  const { slug } = await params;
  const { aviso, retorno: retornoParam, status: statusParam, busca: buscaParam, pesquisa: pesquisaParam, pagina: paginaParam } = await searchParams;
  const status = [...TABS, EXTRA].some((t) => t.key === statusParam) ? String(statusParam) : "todas";
  const pesquisa = typeof pesquisaParam === "string" && /^[0-9a-f-]{36}$/.test(pesquisaParam) ? pesquisaParam : null;
  const busca = typeof buscaParam === "string" ? buscaParam.trim().toLowerCase().slice(0, 60) : "";
  const pagina = typeof paginaParam === "string" && /^\d{1,5}$/.test(paginaParam) ? Math.max(1, Number(paginaParam)) : 1;
  const retorno = NPS_RETORNO.some((t) => t.key === retornoParam) ? String(retornoParam) : "todas";
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Respostas (NPS)" moduleOff={await permBlockedByModule(client.id, "nps", "tela")} />;
  const supabase = await createClient();
  // Filtros, busca e paginação acontecem no banco (survey_responses_page): a página recebe só as linhas de uma página.
  const [{ data: feed }, { data: filtered }] = status === "nps" ? [{ data: null }, { data: null }] : await Promise.all([
    supabase.rpc("survey_responses_page", { p_client_id: client.id, p_status: status, p_survey: pesquisa, p_search: busca, p_limit: PAGE_SIZE, p_offset: (pagina - 1) * PAGE_SIZE }),
    pesquisa ? supabase.from("surveys").select("name").eq("id", pesquisa).eq("client_id", client.id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const result = (feed ?? { total: 0, rows: [] }) as { total: number; rows: Row[] };
  const rows = result.rows;
  const total = Number(result.total);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const surveyName = (filtered as { name: string } | null)?.name ?? "Pesquisa";

  const loopHref = (p: Record<string, string | null>) => {
    const u = new URLSearchParams();
    const merged = { status, busca: busca || null, pesquisa, pagina: null, retorno: null, ...p };
    Object.entries(merged).forEach(([k, v]) => v && !(k === "status" && v === "todas") && u.set(k, v));
    const s = u.toString();
    return s ? `/c/${slug}/nps/respostas?${s}` : `/c/${slug}/nps/respostas`;
  };

  // Página além do fim (ex.: link antigo depois de um filtro): vai para a última que existe.
  if (status !== "nps" && pagina > pages) redirect(loopHref({ pagina: pages > 1 ? String(pages) : null }));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Satisfação", href: `/c/${slug}/nps` }, { label: "Respostas" }]} title="Respostas" />
      <Notice message={aviso} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex flex-wrap gap-2 text-sm" aria-label="Filtro">
          {[...TABS, ...(status === EXTRA.key ? [EXTRA] : [])].map((t) => {
            // "Pesquisas" também limpa o filtro de pesquisa específica.
            const on = t.key === status && !(t.key === "todas" && pesquisa);
            return <Link key={t.key} href={loopHref(t.key === "todas" ? { status: t.key, pesquisa: null } : { status: t.key })} aria-current={on ? "page" : undefined} className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${on ? "border-ink bg-ink text-white" : "border-line bg-surface text-muted hover:text-ink"}`}>{t.label}</Link>;
          })}
          {pesquisa && (
            <Link href={loopHref({ pesquisa: null })} className="flex items-center gap-1.5 rounded-lg border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-white" title="Remover filtro de pesquisa">
              {surveyName} <span aria-hidden>✕</span>
            </Link>
          )}
        </nav>
        {status !== "nps" && <form action={`/c/${slug}/nps/respostas`} className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-sm text-muted focus-within:border-accent">
          {status !== "todas" && <input type="hidden" name="status" value={status} />}
          {pesquisa && <input type="hidden" name="pesquisa" value={pesquisa} />}
          <SearchIcon />
          <input name="busca" defaultValue={busca} placeholder="Buscar por nome ou texto" aria-label="Buscar por nome ou texto" className="w-56 bg-transparent text-ink outline-none placeholder:text-muted" />
        </form>}
      </div>

      {status === "nps" ? (
        <NpsTradicional slug={slug} clientId={client.id} clientName={client.name} retorno={retorno} pagina={pagina} hrefFor={loopHref} />
      ) : rows.length === 0 ? <Empty>Nenhuma resposta aqui ainda.</Empty> : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="border-b border-line text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
              <tr>
                <th className="w-14 px-4 py-3"><span className="sr-only">Nota</span></th>
                <th className="px-4 py-3">Contato</th>
                <th className="px-4 py-3">Pesquisa</th>
                <th className="px-4 py-3">Nota</th>
                <th className="px-4 py-3">Comentário</th>
                <th className="px-4 py-3">Quando</th>
                <th className="px-4 py-3">Loop</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-accent-soft/40">
                  <td className="px-4 py-3">
                    {r.score !== null ? (
                      <span className={`grid size-7 place-items-center rounded-lg text-xs font-semibold ${CAT_CLASS(r.score, r.score_type)}`}>{r.score}</span>
                    ) : <span className="grid size-7 place-items-center rounded-lg bg-ground text-xs text-muted">—</span>}
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/c/${slug}/nps/respostas/${r.id}`} className="flex items-center gap-2.5 hover:text-accent">
                      {r.contact_name ? <Avatar name={r.contact_name} size="size-7 text-[11px]" /> : <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ground text-xs text-muted">?</span>}
                      <span className={r.contact_name ? "font-medium" : "text-muted"}>{r.contact_name ?? "Anônimo"}</span>
                    </Link>
                  </td>
                  <td className="max-w-[200px] truncate px-4 py-3 text-muted">{r.survey_name}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-xs text-muted">{r.score === null ? "—" : r.score_type === "escala_1_5" ? `${r.score}/5` : `${r.score}/10`}</td>
                  <td className="max-w-[300px] truncate px-4 py-3 text-muted">{r.comment ? `“${r.comment}”` : "—"}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted">{formatRelative(r.created_at)}</td>
                  <td className="px-4 py-3">
                    {r.mode === "anonima" ? (
                      <span className="inline-block w-24 rounded-md border border-line px-2 py-0.5 text-[11px] font-medium text-muted">Anônima</span>
                    ) : r.replied_at ? (
                      <Link href={`/c/${slug}/nps/respostas/${r.id}#responder`} title="Ver o retorno enviado"><Pill tone="ok">Respondida</Pill></Link>
                    ) : canReply(r) ? (
                      <Link href={`/c/${slug}/nps/respostas/${r.id}#responder`} className={`inline-flex items-center whitespace-nowrap rounded-md px-2.5 py-0.5 text-[11px] font-semibold hover:underline ${needsReturn(r) ? "bg-bad-soft text-bad" : "bg-accent-soft text-accent"}`}>
                        Responder
                      </Link>
                    ) : <span className="inline-block w-24 rounded-md bg-ground px-2 py-0.5 text-[11px] text-muted">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {status !== "nps" && total > 0 && (
        <nav className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted" aria-label="Paginação">
          <span>{total === 1 ? "1 resposta" : `${total} respostas`} · página {pagina} de {pages}</span>
          <div className="flex gap-2">
            {pagina > 1 ? <Link href={loopHref({ pagina: pagina > 2 ? String(pagina - 1) : null })} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-ground">← Anterior</Link> : null}
            {pagina < pages ? <Link href={loopHref({ pagina: String(pagina + 1) })} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-ground">Próxima →</Link> : null}
          </div>
        </nav>
      )}
    </div>
  );
}
