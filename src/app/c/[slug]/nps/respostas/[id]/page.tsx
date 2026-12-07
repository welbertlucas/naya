import Link from "next/link";
import { notFound } from "next/navigation";
import { Avatar, Card, NoAccess, PageHeader, Pill } from "@/components/ui";
import { SurveyReply } from "@/components/survey-reply";
import { CHANNEL_LABEL } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay, formatTime } from "@/lib/format";
import { npsCategory, REPLY_CHANNEL_LABEL, suggestedReply } from "@/lib/nps";
import { loadReplyOptions } from "@/lib/nps-reply-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

type Answer = { question_id: string; value: { score?: number; option?: string; options?: string[]; text?: string; bool?: boolean }; survey_questions: { text: string; type: string; sort: number } };

// Detalhe de uma resposta: todas as perguntas e respostas de uma survey_responses, o contato (quando
// identificada) e a linha do tempo — mesmo espírito do detalhe de uma avaliação do NPS tradicional, só que
// numa página própria (a resposta pode ter várias perguntas, não cabe inline na lista). Responder continua
// pelo mesmo atalho (SurveyReply): canal da conversa já existente ou e-mail, nunca um chat novo.
export default async function SurveyResponseDetailPage({ params }: PageProps<"/c/[slug]/nps/respostas/[id]">) {
  const { slug, id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Respostas (NPS)" moduleOff={await permBlockedByModule(client.id, "nps", "tela")} />;
  const supabase = await createClient();
  const { data: response } = await supabase.from("survey_responses")
    .select(`
      id, created_at, conversation_id, reply_text, reply_channel, replied_at, replied_by_name,
      surveys:surveys!survey_responses_survey_id_fkey(name, mode),
      survey_invites:survey_invites!survey_responses_invite_id_fkey(created_at, created_by_name, contact_id, channel, contacts:contacts!survey_invites_contact_id_fkey(name, phone, email, opted_out_at, created_at))
    `)
    .eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!response) notFound();
  const { data: answers } = await supabase.from("survey_answers")
    .select("question_id, value, survey_questions:survey_questions!survey_answers_question_id_fkey(text, type, sort)")
    .eq("response_id", id).eq("client_id", client.id).order("survey_questions(sort)");

  const survey = response.surveys as unknown as { name: string; mode: string };
  const contactId = (response.survey_invites as unknown as { contact_id: string | null } | null)?.contact_id ?? null;
  // Contexto do contato (só identificada): última visita = último agendamento "compareceu"; NPS anterior = a nota
  // NPS mais recente ANTES desta resposta, venha ela de outra pesquisa ou do NPS tradicional (nps_responses).
  const [lastVisit, previousNps] = contactId ? await Promise.all([
    // Fato derivado, pela chave do servidor e preso à empresa: a página exige "nps" e quem tem só ele não lê a Agenda linha a linha (M3).
    createAdminClient().from("appointments").select("starts_at").eq("client_id", client.id).eq("contact_id", contactId).eq("status", "compareceu")
      .order("starts_at", { ascending: false }).limit(1).maybeSingle().then((r) => r.data?.starts_at ?? null),
    (async () => {
      const { data: invites } = await supabase.from("survey_invites").select("response_id").eq("client_id", client.id).eq("contact_id", contactId).not("response_id", "is", null).neq("response_id", id);
      const responseIds = (invites ?? []).map((i) => i.response_id as string);
      const [{ data: fromSurvey }, { data: fromNps }] = await Promise.all([
        responseIds.length
          ? supabase.from("survey_answers").select("value, created_at, survey_questions:survey_questions!survey_answers_question_id_fkey!inner(type)")
            .eq("client_id", client.id).in("response_id", responseIds).eq("survey_questions.type", "nps").lt("created_at", response.created_at)
            .order("created_at", { ascending: false }).limit(1).maybeSingle()
          : Promise.resolve({ data: null }),
        supabase.from("nps_responses").select("score, created_at").eq("client_id", client.id).eq("contact_id", contactId).lt("created_at", response.created_at)
          .order("created_at", { ascending: false }).limit(1).maybeSingle(),
      ]);
      const a = fromSurvey ? { score: (fromSurvey.value as { score?: number }).score ?? null, at: fromSurvey.created_at as string } : null;
      const b = fromNps ? { score: fromNps.score as number, at: fromNps.created_at as string } : null;
      const best = a && b ? (a.at > b.at ? a : b) : a ?? b;
      return best?.score !== null && best?.score !== undefined ? best : null;
    })(),
  ]) : [null, null];
  const daysAgo = (iso: string) => Math.max(0, Math.round((Date.parse(response.created_at) - Date.parse(iso)) / 86_400_000));
  const invite = response.survey_invites as unknown as { created_at: string; created_by_name: string | null; contact_id: string | null; channel: string | null; contacts: { name: string | null; phone: string | null; email: string | null; opted_out_at: string | null; created_at: string } | null } | null;
  const contact = invite?.contacts ?? null;
  const replyOpts = (await loadReplyOptions(client.id, [{ key: "r", conversationId: response.conversation_id, phone: contact?.phone ?? null, optOut: !!contact?.opted_out_at }])).get("r")!;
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
      <PageHeader
        crumbs={[{ label: "Respostas", href: `/c/${slug}/nps/respostas` }, { label: contact?.name ?? "Anônimo" }]}
        title={`Resposta${contact?.name ? ` de ${contact.name}` : ""}`}
        pill={survey.mode === "anonima" && !contact ? <Pill tone="muted">Anônima</Pill> : undefined}
        actions={response.conversation_id ? (
          <Link href={`/c/${slug}/conversas?c=${response.conversation_id}`} className="rounded-lg bg-ink px-3 py-1.5 text-sm font-medium text-white hover:bg-black">
            Abrir conversa com o contato
          </Link>
        ) : undefined}
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-4 rounded-xl border border-line bg-surface p-5">
            {score !== null && (
              <span className={`grid size-14 shrink-0 place-items-center rounded-2xl text-xl font-bold ${cat ? CAT_CLASS[cat] : "bg-ground text-ink"}`}>{score}</span>
            )}
            <div className="flex flex-1 flex-col gap-0.5">
              <span className="font-medium">{survey.name}</span>
              <span className="text-xs text-muted">
                Respondida em {new Date(response.created_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} às {formatTime(response.created_at)}
                {invite?.channel ? ` · via ${CHANNEL_LABEL[invite.channel] ?? invite.channel}` : !response.conversation_id ? " · sem conversa ligada" : ""}
              </span>
            </div>
            {cat && <Pill tone={cat === "promotor" ? "ok" : cat === "passivo" ? "warn" : "bad"}>{CAT_LABEL[cat]}</Pill>}
          </div>

          <Card>
            <ul className="flex flex-col divide-y divide-line">
              {rows.map((a) => (
                <li key={a.question_id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">{a.survey_questions.text}</span>
                  <span className="text-sm text-ink">
                    {a.value.score !== undefined && `${a.value.score}${a.survey_questions.type === "escala_1_5" ? "/5" : ""}`}
                    {a.value.option !== undefined && a.value.option}
                    {a.value.options !== undefined && a.value.options.join(", ")}
                    {a.value.bool !== undefined && (a.value.bool ? "Sim" : "Não")}
                    {a.value.text !== undefined && `“${a.value.text}”`}
                  </span>
                </li>
              ))}
              {!rows.length && <li className="text-sm text-muted">Sem respostas registradas.</li>}
            </ul>
          </Card>

          <Card id="responder" title="Responder">
            {response.replied_at ? (
              <p className="flex flex-col gap-0.5 rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">
                <span>Respondido por {response.replied_by_name ?? "equipe"} {REPLY_CHANNEL_LABEL[response.reply_channel ?? ""] ?? "pelo canal da conversa"} em {formatDay(response.replied_at)}</span>
                {response.reply_text && <span className="text-muted">“{response.reply_text}”</span>}
              </p>
            ) : (
              <SurveyReply
                slug={slug}
                responseId={response.id}
                contactId={invite?.contact_id ?? null}
                suggestion={suggestion}
                options={replyOpts}
                email={contact?.email ?? null}
              />
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          {contact && (
            <Card title="Contato">
              <div className="flex items-center gap-2.5 border-b border-line pb-3">
                <Avatar name={contact.name ?? "Cliente"} />
                <div className="flex flex-col">
                  <Link href={`/c/${slug}/contatos/${invite?.contact_id}`} className="text-sm font-medium hover:underline">{contact.name ?? "Cliente"}</Link>
                  <span className="text-xs text-muted">Cliente desde {new Date(contact.created_at).toLocaleDateString("pt-BR", { month: "short", year: "numeric", timeZone: "America/Sao_Paulo" }).replace(". de ", "/").replace(" de ", "/")}</span>
                </div>
              </div>
              <dl className="mt-3 flex flex-col gap-2 text-xs">
                <div className="flex justify-between gap-2"><dt className="text-muted">Telefone</dt><dd className="font-medium">{contact.phone ?? "—"}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-muted">Última visita</dt><dd className="font-medium">{lastVisit ? formatRelativeDay(lastVisit) : "—"}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-muted">NPS anterior</dt><dd className="font-medium">{previousNps ? `${previousNps.score} (há ${daysAgo(previousNps.at)} dias)` : "—"}</dd></div>
              </dl>
            </Card>
          )}
          <Card title="Linha do tempo">
            <ol className="flex flex-col">
              <TimelineItem first label="Resposta recebida" detail={`${formatDay(response.created_at)} · ${formatTime(response.created_at)}`} />
              {response.replied_at && <TimelineItem label={`Retorno enviado por ${response.replied_by_name ?? "equipe"}`} detail={`${formatDay(response.replied_at)} · ${formatTime(response.replied_at)}`} />}
              {invite && <TimelineItem label={`Pesquisa enviada${invite.created_by_name ? ` por ${invite.created_by_name}` : ""}`} detail={`${formatDay(invite.created_at)} · ${formatTime(invite.created_at)}${invite.channel ? ` · ${CHANNEL_LABEL[invite.channel] ?? invite.channel}` : ""}`} last />}
              {!invite && <TimelineItem label="Respondida pelo link público" detail={survey.mode === "anonima" ? "Pesquisa anônima" : "Sem convite individual"} last />}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}

const formatRelativeDay = (iso: string) => {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return days <= 0 ? "hoje" : days === 1 ? "ontem" : `há ${days} dias`;
};

function TimelineItem({ label, detail, first = false, last = false }: { label: string; detail: string; first?: boolean; last?: boolean }) {
  return (
    <li className="relative flex gap-2.5 pb-3 last:pb-0">
      {!last && <span className="absolute left-[3.5px] top-3 h-full w-px bg-line" aria-hidden />}
      <span className={`mt-1.5 size-2 shrink-0 rounded-full ${first ? "bg-ink" : "bg-line"}`} aria-hidden />
      <span className="flex flex-col gap-0.5">
        <span className={`text-xs font-medium ${first ? "" : "text-muted"}`}>{label}</span>
        <span className="text-[11px] text-muted">{detail}</span>
      </span>
    </li>
  );
}
