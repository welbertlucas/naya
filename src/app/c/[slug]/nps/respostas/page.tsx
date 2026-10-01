import Link from "next/link";
import { Avatar, Empty, NoAccess, Notice, Pill } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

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
const TABS = [
  { key: "todas", label: "Todas as pesquisas" },
  { key: "baixa", label: "Nota ≤ 6" },
  { key: "identificada", label: "Identificadas" },
  { key: "anonima", label: "Anônimas" },
  { key: "sem_retorno", label: "Sem retorno" },
];

// Respostas: caixa de leitura/análise de todas as respostas de todas as pesquisas personalizadas do cliente
// (survey_responses_feed() no banco) — NÃO é uma central de atendimento. O objetivo aqui é analisar o
// feedback e, quando fizer sentido, levar pra conversa existente do contato (coluna "Loop" → /conversas?c=...,
// o mesmo deep-link já usado em Contatos e Agenda). Responder de fato acontece em Conversas ou no atalho
// rápido da tela de detalhe; esta lista nunca grava mensagem nem abre um chat próprio.
export default async function SurveyResponsesPage({ params, searchParams }: PageProps<"/c/[slug]/nps/respostas">) {
  const { slug } = await params;
  const { aviso, status: statusParam, busca: buscaParam } = await searchParams;
  const status = TABS.some((t) => t.key === statusParam) ? String(statusParam) : "todas";
  const busca = typeof buscaParam === "string" ? buscaParam.trim().toLowerCase().slice(0, 60) : "";
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Respostas (NPS)" />;
  const supabase = await createClient();
  const { data: feed } = await supabase.rpc("survey_responses_feed", { p_client_id: client.id });
  const all = (feed ?? []) as Row[];
  const rows = all.filter((r) => {
    if (status === "baixa" && !(r.score !== null && r.score <= 6)) return false;
    if (status === "identificada" && r.mode !== "identificada") return false;
    if (status === "anonima" && r.mode !== "anonima") return false;
    if (status === "sem_retorno" && r.replied_at) return false;
    if (busca) {
      const haystack = `${r.contact_name ?? ""} ${r.comment ?? ""}`.toLowerCase();
      if (!haystack.includes(busca)) return false;
    }
    return true;
  });

  const loopHref = (p: Record<string, string | null>) => {
    const u = new URLSearchParams();
    const merged = { status, busca: busca || null, ...p };
    Object.entries(merged).forEach(([k, v]) => v && !(k === "status" && v === "todas") && u.set(k, v));
    const s = u.toString();
    return s ? `/c/${slug}/nps/respostas?${s}` : `/c/${slug}/nps/respostas`;
  };

  return (
    <div className="flex flex-col gap-5">
      <nav className="flex gap-2 text-sm">
        <Link href={`/c/${slug}/nps`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Visão geral</Link>
        <Link href={`/c/${slug}/nps/pesquisas`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Pesquisas</Link>
        <Link href={`/c/${slug}/nps/respostas`} className="rounded-lg bg-ink px-3 py-1.5 font-medium text-white">Respostas</Link>
      </nav>
      <Notice message={aviso} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="inline-flex flex-wrap overflow-hidden self-start rounded-lg border border-line bg-surface text-sm" aria-label="Filtro">
          {TABS.map((t) => (
            <Link key={t.key} href={loopHref({ status: t.key })} aria-current={t.key === status ? "page" : undefined} className={`px-3 py-1.5 ${t.key === status ? "bg-ink text-white" : "hover:bg-ground"}`}>{t.label}</Link>
          ))}
        </nav>
        <form action={`/c/${slug}/nps/respostas`} className="flex items-center">
          {status !== "todas" && <input type="hidden" name="status" value={status} />}
          <input name="busca" defaultValue={busca} placeholder="Buscar por nome ou texto" aria-label="Buscar por nome ou texto" className="w-64 rounded-full border border-line bg-surface px-3 py-1.5 text-sm" />
        </form>
      </div>

      {rows.length === 0 ? <Empty>Nenhuma resposta aqui ainda.</Empty> : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-line text-left text-muted">
              <tr>
                <th className="px-4 py-3 font-normal">Contato</th>
                <th className="px-4 py-3 font-normal">Pesquisa</th>
                <th className="px-4 py-3 font-normal">Nota</th>
                <th className="px-4 py-3 font-normal">Comentário</th>
                <th className="px-4 py-3 font-normal">Quando</th>
                <th className="px-4 py-3 font-normal">Loop</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-accent-soft/40">
                  <td className="px-4 py-3">
                    <Link href={`/c/${slug}/nps/respostas/${r.id}`} className="flex items-center gap-2.5 hover:text-accent">
                      <Avatar name={r.contact_name ?? "Anônimo"} size="size-7 text-[11px]" />
                      <span className="font-medium">{r.contact_name ?? "Anônimo"}</span>
                    </Link>
                  </td>
                  <td className="max-w-[220px] truncate px-4 py-3 text-muted">{r.survey_name}</td>
                  <td className="px-4 py-3">
                    {r.score !== null ? (
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${CAT_CLASS(r.score, r.score_type)}`}>{r.score}{r.score_type === "escala_1_5" ? "/5" : ""}</span>
                    ) : <span className="text-muted">—</span>}
                  </td>
                  <td className="max-w-[320px] truncate px-4 py-3 text-muted">{r.comment ? `“${r.comment}”` : "—"}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted">{formatDay(r.created_at)}</td>
                  <td className="px-4 py-3">
                    {r.mode === "anonima" ? (
                      <Pill tone="muted">Anônima</Pill>
                    ) : r.replied_at ? (
                      <Pill tone="ok">Respondida</Pill>
                    ) : r.conversation_id ? (
                      <Link href={`/c/${slug}/conversas?c=${r.conversation_id}`} className="inline-flex items-center whitespace-nowrap rounded-full bg-bad-soft px-2.5 py-0.5 text-xs font-medium text-bad hover:underline">Abrir conversa</Link>
                    ) : <span className="text-muted">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
