import Link from "next/link";
import { notFound } from "next/navigation";
import { Avatar, Card, NoAccess, Pill } from "@/components/ui";
import { SurveyReply } from "@/components/survey-reply";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay } from "@/lib/format";
import { npsCategory, suggestedReply } from "@/lib/nps";
import { questionTypeLabel } from "@/lib/survey-rules";
import { createClient } from "@/lib/supabase/server";

type Answer = { question_id: string; value: { score?: number; option?: string; options?: string[]; text?: string; bool?: boolean }; survey_questions: { text: string; type: string; sort: number } };

// Detalhe de uma resposta: todas as perguntas e respostas de uma survey_responses, o contato (quando
// identificada) e a linha do tempo — mesmo espírito do detalhe de uma avaliação do NPS tradicional, só que
// numa página própria (a resposta pode ter várias perguntas, não cabe inline na lista). Responder continua
// pelo mesmo atalho (SurveyReply): canal da conversa já existente ou e-mail, nunca um chat novo.
export default async function SurveyResponseDetailPage({ params }: PageProps<"/c/[slug]/nps/respostas/[id]">) {
  const { slug, id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Respostas (NPS)" />;
  const supabase = await createClient();
  const { data: response } = await supabase.from("survey_responses")
    .select(`
      id, created_at, conversation_id, reply_text, reply_channel, replied_at, replied_by_name,
      surveys:surveys!survey_responses_survey_id_fkey(name, mode),
      survey_invites:survey_invites!survey_responses_invite_id_fkey(created_at, contact_id, contacts:contacts!survey_invites_contact_id_fkey(name, phone, email, opted_out_at, created_at))
    `)
    .eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!response) notFound();
  const { data: answers } = await supabase.from("survey_answers")
    .select("question_id, value, survey_questions:survey_questions!survey_answers_question_id_fkey(text, type, sort)")
    .eq("response_id", id).eq("client_id", client.id).order("survey_questions(sort)");

  const survey = response.surveys as unknown as { name: string; mode: string };
  const invite = response.survey_invites as unknown as { created_at: string; contact_id: string | null; contacts: { name: string | null; phone: string | null; email: string | null; opted_out_at: string | null; created_at: string } | null } | null;
  const contact = invite?.contacts ?? null;
  const rows = (answers ?? []) as unknown as Answer[];
  const scoreRow = rows.find((a) => a.survey_questions.type === "nps" || a.survey_questions.type === "escala_1_5") ?? null;
  const score = scoreRow?.value.score ?? null;
  const cat = score !== null && scoreRow?.survey_questions.type === "nps" ? npsCategory(score) : null;
  const CAT_CLASS = { promotor: "bg-ok-soft text-ok", passivo: "bg-warn-soft text-warn", detrator: "bg-bad-soft text-bad" } as const;
  const CAT_LABEL = { promotor: "Promotor", passivo: "Passivo", detrator: "Detrator" } as const;
  const suggestion = score !== null && scoreRow?.survey_questions.type === "nps"
    ? suggestedReply({ score, name: contact?.name ?? null, company: client.name, attendant: null })
    : `Oi${contact?.name ? `, ${contact.name.split(" ")[0]}` : ""}! Obrigado por responder a pesquisa "${survey.name}". Vi sua resposta aqui e quero te ajudar com isso.`;

  return (
    <div className="flex flex-col gap-5">
      <nav className="flex gap-2 text-sm">
        <Link href={`/c/${slug}/nps`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Visão geral</Link>
        <Link href={`/c/${slug}/nps/pesquisas`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Pesquisas</Link>
        <Link href={`/c/${slug}/nps/respostas`} className="rounded-lg bg-ink px-3 py-1.5 font-medium text-white">Respostas</Link>
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col">
          <Link href={`/c/${slug}/nps/respostas`} className="text-xs text-muted hover:text-accent">← Todas as respostas</Link>
          <h2 className="font-display text-xl font-semibold">Resposta{contact?.name ? ` de ${contact.name}` : ""}</h2>
        </div>
        <div className="flex items-center gap-2">
          {survey.mode === "anonima" && !contact && <Pill tone="muted">Anônima</Pill>}
          {response.conversation_id && (
            <Link href={`/c/${slug}/conversas?c=${response.conversation_id}`} className="rounded-lg bg-ink px-3 py-1.5 text-sm font-medium text-white hover:bg-black">
              Abrir conversa com o contato
            </Link>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-4 rounded-xl border border-line bg-surface p-5">
            {score !== null && (
              <span className={`grid size-14 shrink-0 place-items-center rounded-2xl text-xl font-bold ${cat ? CAT_CLASS[cat] : "bg-ground text-ink"}`}>{score}</span>
            )}
            <div className="flex flex-1 flex-col gap-0.5">
              <span className="font-medium">{survey.name}</span>
              <span className="text-xs text-muted">Respondida em {formatDay(response.created_at)}{response.conversation_id ? "" : " · sem conversa ligada"}</span>
            </div>
            {cat && <Pill tone={cat === "promotor" ? "ok" : cat === "passivo" ? "warn" : "bad"}>{CAT_LABEL[cat]}</Pill>}
          </div>

          <Card title="Respostas">
            <ul className="flex flex-col divide-y divide-line">
              {rows.map((a) => (
                <li key={a.question_id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">{a.survey_questions.text}</span>
                  <span className="text-sm">
                    {a.value.score !== undefined && `${a.value.score}${a.survey_questions.type === "escala_1_5" ? "/5" : ""}`}
                    {a.value.option !== undefined && a.value.option}
                    {a.value.options !== undefined && a.value.options.join(", ")}
                    {a.value.bool !== undefined && (a.value.bool ? "Sim" : "Não")}
                    {a.value.text !== undefined && `“${a.value.text}”`}
                  </span>
                  <span className="text-[11px] text-muted">{questionTypeLabel(a.survey_questions.type)}</span>
                </li>
              ))}
              {!rows.length && <li className="text-sm text-muted">Sem respostas registradas.</li>}
            </ul>
          </Card>

          <Card title="Responder">
            {response.replied_at ? (
              <p className="flex flex-col gap-0.5 rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">
                <span>Respondido por {response.replied_by_name ?? "equipe"} {response.reply_channel === "email" ? "por e-mail" : "pelo canal da conversa"} em {formatDay(response.replied_at)}</span>
                {response.reply_text && <span className="text-muted">“{response.reply_text}”</span>}
              </p>
            ) : (
              <SurveyReply
                slug={slug}
                responseId={response.id}
                contactId={invite?.contact_id ?? null}
                suggestion={suggestion}
                hasConversation={!!response.conversation_id}
                email={contact?.email ?? null}
                optOut={!!contact?.opted_out_at}
              />
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          {contact && (
            <Card title="Contato">
              <div className="flex items-center gap-2.5">
                <Avatar name={contact.name ?? "Cliente"} />
                <div className="flex flex-col">
                  <Link href={`/c/${slug}/contatos/${invite?.contact_id}`} className="font-medium hover:underline">{contact.name ?? "Cliente"}</Link>
                  <span className="text-xs text-muted">{contact.phone ?? "sem telefone"}</span>
                  <span className="text-xs text-muted">Cliente desde {formatDay(contact.created_at)}</span>
                </div>
              </div>
            </Card>
          )}
          <Card title="Linha do tempo">
            <ul className="flex flex-col gap-3">
              <li className="flex flex-col gap-0.5">
                <span className="text-xs font-medium">Resposta recebida</span>
                <span className="text-[11px] text-muted">{formatDay(response.created_at)}</span>
              </li>
              {invite && (
                <li className="flex flex-col gap-0.5">
                  <span className="text-xs font-medium text-muted">Convite enviado</span>
                  <span className="text-[11px] text-muted">{formatDay(invite.created_at)}</span>
                </li>
              )}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
