import Link from "next/link";
import { notFound } from "next/navigation";
import { discardDraft, generatePendencies, setQuestionnaireStatus } from "../actions";
import { CopyButton } from "@/components/copy-button";
import { QuestionnaireEditor } from "@/components/questionnaire-editor";
import { SendFromQuestionnaire } from "@/components/send-questionnaire";
import { Card, Empty, NoAccess, Notice, PageHeader, Pill, ghostButtonClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay } from "@/lib/format";
import { emailSender } from "@/lib/questionnaire-sender";
import { normalizeQuestions, questionTypeLabel, type Question } from "@/lib/questionnaire-rules";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

export const metadata = { title: "Questionário" };

type Version = { id: string; version: number | null; status: string; title: string; intro: string | null; thank_you_text: string; questions: unknown; acceptance_required: boolean; acceptance_text: string | null; published_at: string | null };

export default async function QuestionnairePage({ params, searchParams }: PageProps<"/c/[slug]/questionarios/[id]">) {
  const { slug, id } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "questionarios")) return <NoAccess area="Questionários" moduleOff={await permBlockedByModule(client.id, "questionarios", "tela")} />;
  const canAnswers = hasPerm(perms, "questionarios_respostas");
  const supabase = await createClient();
  const { data: q } = await supabase.from("questionnaires").select("id, name, description, status, required, sensitivity, current_version_id").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!q) notFound();
  const [{ data: versionRows }, { data: assignRows }] = await Promise.all([
    supabase.from("questionnaire_versions").select("id, version, status, title, intro, thank_you_text, questions, acceptance_required, acceptance_text, published_at").eq("questionnaire_id", id).order("created_at", { ascending: false }),
    supabase.from("questionnaire_assignments").select("id, status, origin, token, created_at, contact_id, contacts:contacts!questionnaire_assignments_contact_id_fkey(name), questionnaire_versions:questionnaire_versions!questionnaire_assignments_version_id_fkey(version)").eq("questionnaire_id", id).in("status", ["pendente", "enviado"]).order("created_at", { ascending: false }).limit(50),
  ]);
  const versions = (versionRows ?? []) as Version[];
  const draft = versions.find((v) => v.status === "rascunho") ?? null;
  const published = versions.filter((v) => v.status === "publicada");
  const current = versions.find((v) => v.id === q.current_version_id) ?? null;
  const source = draft ?? current; // o editor começa do rascunho ou, se não houver, da versão atual (editar = nova versão)
  const nextVersion = (published[0]?.version ?? 0) + 1;
  const assigns = (assignRows ?? []) as unknown as { id: string; status: string; origin: string; token: string; created_at: string; contact_id: string; contacts: { name: string | null } | null; questionnaire_versions: { version: number | null } | null }[];
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const sender = await emailSender(supabase, client.id, slug);
  const hidden = (<><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} /></>);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Questionários", href: `/c/${slug}/questionarios` }, { label: q.name }]} title={q.name}
        pill={<span className="flex flex-wrap gap-1.5"><Pill tone={q.status === "ativo" ? "ok" : "muted"}>{q.status === "ativo" ? "Ativo" : "Arquivado"}</Pill><Pill tone={current ? "brand" : "warn"}>{current ? `Versão ${current.version}` : "Sem versão publicada"}</Pill>{q.required && <Pill tone="warn">Obrigatório</Pill>}{q.sensitivity === "saude" && <Pill tone="bad">Dados de saúde</Pill>}</span>} />
      <Notice message={typeof aviso === "string" ? aviso : undefined} />

      {current && q.status === "ativo" && (
        <Card title="Enviar questionário" note="a um contato que já está no cadastro; o link é individual e vale para uma única resposta">
          <SendFromQuestionnaire key={current.id} slug={slug} questionnaire={{ id: q.id, name: q.name }} sender={sender} />
          <p className="mt-2 text-xs text-muted">Também dá para enviar pela ficha do contato (Radar → Contatos): + Enviar questionário.</p>
        </Card>
      )}

      <Card title="Montar" note={draft ? "há um rascunho em andamento" : current ? "salvar cria o rascunho de uma nova versão" : "ainda não publicado"}>
        <QuestionnaireEditor key={`${draft?.id ?? current?.id ?? "novo"}`} slug={slug} id={id} nextVersion={nextVersion}
          meta={{ name: q.name, description: q.description ?? "", required: q.required, saude: q.sensitivity === "saude" }}
          draft={{ title: source?.title ?? q.name, intro: source?.intro ?? "", thankYou: source?.thank_you_text ?? "Obrigado! Recebemos as suas respostas.", questions: normalizeQuestions(source?.questions), acceptanceRequired: source?.acceptance_required ?? false, acceptanceText: source?.acceptance_text ?? "" }} />
        {draft && current && (
          <form action={discardDraft} className="mt-3 border-t border-line pt-3">{hidden}<button className="text-xs text-muted hover:text-bad">Descartar o rascunho e voltar à versão {current.version}</button></form>
        )}
      </Card>

      <Card title="Versões publicadas" note="cada resposta fica ligada à versão que a pessoa viu; versões publicadas não mudam">
        {published.length === 0 ? <Empty>Nenhuma versão publicada ainda.</Empty> : (
          <ul className="divide-y divide-line text-sm">
            {published.map((v) => (
              <li key={v.id} className="py-2.5">
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2"><b className="font-medium">Versão {v.version}</b>{v.id === q.current_version_id && <Pill tone="ok">atual</Pill>}<span className="text-xs text-muted">publicada em {v.published_at ? formatDay(v.published_at) : "—"} · {v.title}</span></summary>
                  <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5 text-xs text-muted">
                    {normalizeQuestions(v.questions).map((qq: Question) => <li key={qq.key}>{qq.text} <span className="opacity-70">({questionTypeLabel(qq.type)}{qq.required ? ", obrigatória" : ""})</span></li>)}
                  </ol>
                  {v.acceptance_required && <p className="mt-2 rounded-lg bg-ground p-2 text-xs"><b>Aceite desta versão:</b> {v.acceptance_text}</p>}
                </details>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Envios e pendências" note={`${assigns.length} em aberto`} actions={q.required && current && q.status === "ativo" ? (
        <form action={generatePendencies}>{hidden}<button className={ghostButtonClass}>Gerar pendências</button></form>) : undefined}>
        {assigns.length === 0 ? <Empty>Nenhum envio em aberto.{q.required ? " Como o questionário é obrigatório, use “Gerar pendências” para criar uma por contato que ainda não respondeu." : ""}</Empty> : (
          <ul className="divide-y divide-line text-sm">
            {assigns.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/c/${slug}/contatos/${a.contact_id}`} className="hover:text-accent">{a.contacts?.name ?? "Contato"}{a.questionnaire_versions?.version ? <span className="text-xs text-muted"> · versão {a.questionnaire_versions.version}</span> : null}</Link>
                <span className="flex items-center gap-2 text-xs text-muted"><Pill tone={a.status === "enviado" ? "brand" : "bad"}>{a.status === "enviado" ? "Enviado" : "Pendente"}</Pill>{formatDay(a.created_at)}<CopyButton text={`${site}/q/${a.token}`} label="Copiar link" /></span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">A cobrança automática (lembretes) será feita pelas Máquinas, em uma etapa futura.</p>
      </Card>

      <Card title="Respostas">
        {canAnswers ? <Link href={`/c/${slug}/questionarios?aba=respostas`} className="text-sm text-accent hover:underline">Ver as respostas recebidas →</Link>
          : <p className="text-sm text-muted">O seu perfil gerencia os modelos, mas não vê as respostas. Elas podem conter dados sensíveis e exigem a permissão “Respostas dos questionários”.</p>}
      </Card>

      <form action={setQuestionnaireStatus} className="flex items-center gap-3 text-sm">
        {hidden}<input type="hidden" name="status" value={q.status === "ativo" ? "arquivado" : "ativo"} />
        <button className={ghostButtonClass}>{q.status === "ativo" ? "Arquivar questionário" : "Reativar"}</button>
        <span className="text-xs text-muted">{q.status === "ativo" ? "Os links já enviados deixam de receber respostas. " : ""}Arquivar não apaga nada: respostas, versões e aceites continuam guardados.</span>
      </form>
    </div>
  );
}
