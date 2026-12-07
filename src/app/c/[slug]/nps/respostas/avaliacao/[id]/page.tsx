import Link from "next/link";
import { notFound } from "next/navigation";
import { Avatar, Card, NoAccess, PageHeader, Pill } from "@/components/ui";
import { NpsReply } from "@/components/nps-reply";
import { CHANNEL_LABEL } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay, formatTime } from "@/lib/format";
import { npsCategory, REPLY_CHANNEL_LABEL, suggestedReply } from "@/lib/nps";
import { loadReplyOptions } from "@/lib/nps-reply-data";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

const CAT_CLASS = { promotor: "bg-ok-soft text-ok", passivo: "bg-warn-soft text-warn", detrator: "bg-bad-soft text-bad" } as const;
const CAT_LABEL = { promotor: "Promotor", passivo: "Passivo", detrator: "Detrator" } as const;
const APPT_STATUS: Record<string, string> = { marcado: "Marcado", confirmado: "Confirmado", compareceu: "Compareceu", faltou: "Faltou", cancelado: "Cancelado" };
const dateTime = (iso: string) => `${formatDay(iso)} · ${formatTime(iso)}`;

// Detalhe de uma avaliação do NPS tradicional (nps_responses): tudo o que o banco guarda sobre ela. Nada é inventado:
// o que não é armazenado aparece como "não registrado" e a nota no fim da página explica o limite.
export default async function NpsResponseDetailPage({ params }: PageProps<"/c/[slug]/nps/respostas/avaliacao/[id]">) {
  const { slug, id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Respostas (NPS)" moduleOff={await permBlockedByModule(client.id, "nps", "tela")} />;
  const supabase = await createClient();
  const [{ data: r }, { data: answers }, { data: invite }, { data: me }] = await Promise.all([
    supabase.from("nps_responses")
      .select(`id, score, comment, channel, created_at, contact_id, conversation_id, review_requested_at, review_clicked_at, reply_text, reply_channel, replied_at, replied_by_name,
        contacts:contacts!nps_responses_contact_id_fkey(name, phone, email, opted_out_at, created_at),
        professionals:professionals!nps_responses_professional_id_fkey(name),
        appointments:appointments!nps_responses_appointment_id_fkey(starts_at, status, offerings:offerings!appointments_offering_id_fkey(name))`)
      .eq("id", id).eq("client_id", client.id).maybeSingle(),
    supabase.from("nps_answers").select("id, label, score, nps_touchpoints:nps_touchpoints!nps_answers_touchpoint_id_fkey(name, kind)").eq("response_id", id).eq("client_id", client.id).order("created_at"),
    supabase.from("nps_invites").select("created_at, created_by_name, channel, answered_at").eq("response_id", id).eq("client_id", client.id).maybeSingle(),
    supabase.rpc("my_name", { target: client.id }),
  ]);
  if (!r) notFound();
  const contact = r.contacts as unknown as { name: string | null; phone: string | null; email: string | null; opted_out_at: string | null; created_at: string } | null;
  const pro = (r.professionals as unknown as { name: string } | null)?.name ?? null;
  const appt = r.appointments as unknown as { starts_at: string; status: string; offerings: { name: string } | null } | null;
  const cat = npsCategory(r.score);
  const options = r.replied_at ? null : (await loadReplyOptions(client.id, [{ key: "r", conversationId: r.conversation_id, phone: contact?.phone ?? null, optOut: !!contact?.opted_out_at }])).get("r")!;
  const back = `nps/respostas/avaliacao/${id}`;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Respostas", href: `/c/${slug}/nps/respostas?status=nps` }, { label: contact?.name ?? "Cliente" }]} title={`Avaliação${contact?.name ? ` de ${contact.name}` : ""}`}
        actions={r.conversation_id ? (
          <Link href={`/c/${slug}/conversas?c=${r.conversation_id}`} className="rounded-lg bg-ink px-3 py-1.5 text-sm font-medium text-white hover:bg-black">Abrir conversa com o contato</Link>
        ) : undefined} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-4 rounded-xl border border-line bg-surface p-5">
            <span className={`grid size-14 shrink-0 place-items-center rounded-2xl text-xl font-bold ${CAT_CLASS[cat]}`}>{r.score}</span>
            <div className="flex flex-1 flex-col gap-0.5">
              <span className="font-medium">NPS · nota {r.score} de 10</span>
              <span className="text-xs text-muted">Respondida em {dateTime(r.created_at)} · {r.channel ? `via ${CHANNEL_LABEL[r.channel] ?? r.channel}` : "canal não registrado"}</span>
            </div>
            <Pill tone={cat === "promotor" ? "ok" : cat === "passivo" ? "warn" : "bad"}>{CAT_LABEL[cat]}</Pill>
          </div>

          <Card title="O que o cliente disse">
            {r.comment ? <p className="text-sm">“{r.comment}”</p> : <p className="text-sm text-muted">Sem comentário.</p>}
            {(answers ?? []).length > 0 && (
              <ul className="mt-3 flex flex-col divide-y divide-line border-t border-line">
                {(answers ?? []).map((a) => {
                  const t = a.nps_touchpoints as unknown as { name: string } | null;
                  return (
                    <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <span><span className="text-xs font-semibold uppercase tracking-wide text-muted">{t?.name ?? "Ponto de contato"}</span>{a.label !== t?.name && <span className="block">{a.label}</span>}</span>
                      <span className="font-medium tabular-nums">{a.score}/10</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card id="responder" title="Retorno da equipe">
            {r.replied_at ? (
              <p className="flex flex-col gap-0.5 rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">
                <span>Respondido por {r.replied_by_name ?? "equipe"} {REPLY_CHANNEL_LABEL[r.reply_channel ?? ""] ?? "pelo canal da conversa"} em {dateTime(r.replied_at)}</span>
                {r.reply_text && <span className="text-muted">“{r.reply_text}”</span>}
              </p>
            ) : options && (
              <NpsReply slug={slug} surveyId={r.id} back={back} options={options} email={contact?.email ?? null} company={client.name}
                suggestion={suggestedReply({ score: r.score, name: contact?.name ?? null, company: client.name, attendant: (me as string | null) ?? null })} />
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card title="Quem respondeu">
            {contact ? (
              <>
                <div className="flex items-center gap-2.5 border-b border-line pb-3">
                  <Avatar name={contact.name ?? "Cliente"} />
                  <div className="flex flex-col">
                    <Link href={`/c/${slug}/contatos/${r.contact_id}`} className="text-sm font-medium hover:underline">{contact.name ?? "Cliente"}</Link>
                    <span className="text-xs text-muted">Cliente desde {formatDay(contact.created_at)}</span>
                  </div>
                </div>
                <dl className="mt-3 flex flex-col gap-2 text-xs">
                  <div className="flex justify-between gap-2"><dt className="text-muted">Telefone</dt><dd className="font-medium">{contact.phone ?? "—"}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-muted">E-mail</dt><dd className="font-medium">{contact.email ?? "—"}</dd></div>
                  {contact.opted_out_at && <div className="flex justify-between gap-2"><dt className="text-muted">Contato</dt><dd className="font-medium text-warn">pediu para não receber mensagens</dd></div>}
                </dl>
              </>
            ) : <p className="text-sm text-muted">Contato não registrado (foi removido do cadastro).</p>}
          </Card>

          <Card title="Atendimento avaliado">
            <dl className="flex flex-col gap-2 text-xs">
              <div className="flex justify-between gap-2"><dt className="text-muted">Profissional</dt><dd className="font-medium">{pro ?? "não registrado"}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Serviço</dt><dd className="font-medium">{appt?.offerings?.name ?? "não registrado"}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Horário</dt><dd className="font-medium">{appt ? `${dateTime(appt.starts_at)} · ${APPT_STATUS[appt.status] ?? appt.status}` : "não registrado"}</dd></div>
            </dl>
          </Card>

          <Card title="Linha do tempo">
            <ol className="flex flex-col gap-3 text-xs">
              {invite && <li><b>Pesquisa enviada{invite.created_by_name ? ` por ${invite.created_by_name}` : ""}</b><span className="block text-muted">{dateTime(invite.created_at)}{invite.channel ? ` · ${CHANNEL_LABEL[invite.channel] ?? invite.channel}` : ""}</span></li>}
              <li><b>Resposta recebida</b><span className="block text-muted">{dateTime(r.created_at)}</span></li>
              {r.review_requested_at && <li><b>Pedido de avaliação no Google</b><span className="block text-muted">{dateTime(r.review_requested_at)}{r.review_clicked_at ? ` · clicou em ${dateTime(r.review_clicked_at)}` : ""}</span></li>}
              {r.replied_at && <li><b>Retorno enviado por {r.replied_by_name ?? "equipe"}</b><span className="block text-muted">{dateTime(r.replied_at)}</span></li>}
            </ol>
          </Card>
        </div>
      </div>

      <p className="text-xs text-muted">
        Sobre “quem da equipe”: o cliente responde sozinho, pelo link, então a equipe não registra a nota. O banco guarda o <b>nome</b> de quem enviou a pesquisa
        (“Naya” quando é automática) e de quem deu o retorno, mas não o usuário: se a pessoa mudar de nome depois, o registro antigo continua com o nome da época.
      </p>
    </div>
  );
}
