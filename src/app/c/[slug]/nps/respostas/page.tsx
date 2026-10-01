import Link from "next/link";
import { Avatar, Card, NoAccess, Notice, Pill } from "@/components/ui";
import { SurveyReply } from "@/components/survey-reply";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay } from "@/lib/format";
import { npsCategory, suggestedReply } from "@/lib/nps";
import { createClient } from "@/lib/supabase/server";

type Row = {
  id: string; survey_id: string; survey_name: string; mode: string;
  created_at: string; conversation_id: string | null;
  reply_text: string | null; reply_channel: string | null; replied_at: string | null; replied_by_name: string | null;
  contact_id: string | null; contact_name: string | null; contact_phone: string | null; opted_out: boolean;
  answered_count: number; score: number | null; score_type: string | null; comment: string | null;
};
const CAT_CLASS = { promotor: "bg-ok-soft text-ok", passivo: "bg-warn-soft text-warn", detrator: "bg-bad-soft text-bad" } as const;
const TABS = [
  { key: "todas", label: "Todas" },
  { key: "baixa", label: "Nota ≤ 6" },
  { key: "identificada", label: "Identificadas" },
  { key: "anonima", label: "Anônimas" },
  { key: "sem_retorno", label: "Sem retorno" },
];

// Respostas: extensão do NPS (menu NPS → aba Respostas). Lista todas as respostas de todas as pesquisas
// personalizadas do cliente (survey_responses_feed() no banco) e deixa responder cada uma pelo mesmo canal
// da conversa ou por e-mail — igual já existe pro NPS tradicional em "Últimas avaliações". Não cria nenhuma
// tela de atendimento nova: Conversas continua sendo a única área onde a conversa de verdade acontece.
export default async function SurveyResponsesPage({ params, searchParams }: PageProps<"/c/[slug]/nps/respostas">) {
  const { slug } = await params;
  const { aviso, status: statusParam } = await searchParams;
  const status = TABS.some((t) => t.key === statusParam) ? String(statusParam) : "todas";
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Respostas (NPS)" />;
  const supabase = await createClient();
  const { data: feed } = await supabase.rpc("survey_responses_feed", { p_client_id: client.id });
  const all = (feed ?? []) as Row[];
  const rows = all.filter((r) => {
    if (status === "baixa") return r.score !== null && r.score <= 6;
    if (status === "identificada") return r.mode === "identificada";
    if (status === "anonima") return r.mode === "anonima";
    if (status === "sem_retorno") return !r.replied_at;
    return true;
  });

  return (
    <div className="flex flex-col gap-5">
      <nav className="flex gap-2 text-sm">
        <Link href={`/c/${slug}/nps`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Visão geral</Link>
        <Link href={`/c/${slug}/nps/pesquisas`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Pesquisas</Link>
        <Link href={`/c/${slug}/nps/respostas`} className="rounded-lg bg-ink px-3 py-1.5 font-medium text-white">Respostas</Link>
      </nav>
      <Notice message={aviso} />
      <nav className="inline-flex flex-wrap overflow-hidden self-start rounded-lg border border-line bg-surface text-sm" aria-label="Filtro">
        {TABS.map((t) => (
          <Link key={t.key} href={`/c/${slug}/nps/respostas?status=${t.key}`} aria-current={t.key === status ? "page" : undefined} className={`px-3 py-1.5 ${t.key === status ? "bg-ink text-white" : "hover:bg-ground"}`}>{t.label}</Link>
        ))}
      </nav>
      <Card title={TABS.find((t) => t.key === status)!.label} note={`${rows.length} resposta(s)`}>
        <ul className="flex flex-col divide-y divide-line">
          {rows.map((r) => {
            const cat = r.score !== null && r.score_type === "nps" ? npsCategory(r.score) : null;
            const suggestion = r.score !== null && r.score_type === "nps"
              ? suggestedReply({ score: r.score, name: r.contact_name, company: client.name, attendant: null })
              : `Oi${r.contact_name ? `, ${r.contact_name.split(" ")[0]}` : ""}! Obrigado por responder a pesquisa "${r.survey_name}". Vi sua resposta aqui e quero te ajudar com isso.`;
            return (
              <li key={r.id} className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Avatar name={r.contact_name ?? "Anônimo"} size="size-8 text-[11px]" />
                    <div className="flex flex-col">
                      {r.contact_id ? (
                        <Link href={`/c/${slug}/contatos/${r.contact_id}`} className="font-medium hover:underline">{r.contact_name ?? "Cliente"}</Link>
                      ) : (
                        <span className="font-medium text-muted">Anônimo</span>
                      )}
                      <span className="text-xs text-muted">
                        {r.survey_name} · <Link href={`/c/${slug}/nps/respostas/${r.id}`} className="hover:text-accent hover:underline">{r.answered_count} resposta(s)</Link> · {formatDay(r.created_at)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.mode === "anonima" && <Pill tone="muted">Anônima</Pill>}
                    {r.score !== null && (
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${cat ? CAT_CLASS[cat] : "bg-ground text-muted"}`}>{r.score}{r.score_type === "escala_1_5" ? "/5" : ""}</span>
                    )}
                  </div>
                </div>
                {r.comment && <p className="pl-[42px] text-sm text-muted">“{r.comment}”</p>}
                <div className="pl-[42px]">
                  {r.replied_at ? (
                    <p className="flex flex-col gap-0.5 rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">
                      <span>Respondido por {r.replied_by_name ?? "equipe"} {r.reply_channel === "email" ? "por e-mail" : "pelo canal da conversa"} em {formatDay(r.replied_at)}</span>
                      {r.reply_text && <span className="text-muted">“{r.reply_text}”</span>}
                    </p>
                  ) : (
                    <SurveyReply
                      slug={slug}
                      responseId={r.id}
                      contactId={r.contact_id}
                      suggestion={suggestion}
                      hasConversation={!!r.conversation_id}
                      email={null}
                      optOut={r.opted_out}
                    />
                  )}
                </div>
              </li>
            );
          })}
          {!rows.length && <li className="py-3 text-sm text-muted">Nenhuma resposta aqui ainda.</li>}
        </ul>
      </Card>
    </div>
  );
}
