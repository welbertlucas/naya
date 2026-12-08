import Link from "next/link";
import { notFound } from "next/navigation";
import { addQuestion, applyTemplate, duplicateQuestion, publishSurvey, removeQuestion, saveSurveySettings, setSurveyStatus, updateQuestion } from "../../actions";
import { SurveyQuestionRow } from "@/components/survey-question-row";
import { SurveyQuestionsOrder } from "@/components/survey-questions-order";
import { Card, DuplicateIcon, Field, NoAccess, Notice, PageHeader, Pill, PlusIcon, RocketIcon, TrashIcon, ghostButtonClass, inputClass } from "@/components/ui";
import { brandVars } from "@/lib/brand-kit";
import { getBrand } from "@/lib/brand-kit-data";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { QUESTION_TYPES, SURVEY_TEMPLATES } from "@/lib/survey-rules";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";
import { plural } from "@/lib/format";

const STATUS_LABEL: Record<string, string> = { rascunho: "Rascunho", ativa: "Ativa", encerrada: "Encerrada", arquivada: "Arquivada" };
const STATUS_TONE: Record<string, "brand" | "ok" | "warn" | "muted"> = { rascunho: "brand", ativa: "ok", encerrada: "warn", arquivada: "muted" };
const SHORT_TYPE: Record<string, string> = { nps: "NPS 0-10", escala_1_5: "Escala 1-5", escolha_unica: "Escolha única", multipla_escolha: "Múltiplas respostas", sim_nao: "Sim ou não", texto_aberto: "Texto aberto" };
const toDate = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

// Criador de pesquisa: configurações + perguntas (adicionar/editar/duplicar/remover/reordenar). Pesquisas é
// extensão do NPS — reaproveita Card/Field/Notice e o padrão de formulários por linha já usado em Automações.
// "Nova pesquisa" (vindo do botão "+ Nova pesquisa" da lista) é esta mesma tela, só muda o título enquanto
// o rascunho não é publicado — nunca existiu uma rota paralela só pra criação.
export default async function EditSurveyPage({ params, searchParams }: PageProps<"/c/[slug]/nps/pesquisas/[id]/editar">) {
  const { slug, id } = await params;
  const { aviso } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Pesquisas (NPS)" moduleOff={await permBlockedByModule(client.id, "nps", "tela")} />;
  const supabase = await createClient();
  const [{ data: survey }, { data: questions }, { data: touchpoints }, brand] = await Promise.all([
    supabase.from("surveys").select("id, name, description, mode, status, thank_you_text, expires_at, max_responses, token, created_at").eq("id", id).eq("client_id", client.id).maybeSingle(),
    supabase.from("survey_questions").select("id, type, text, options, touchpoint_id, required, sort").eq("survey_id", id).eq("client_id", client.id).order("sort"),
    supabase.from("nps_touchpoints").select("id, name").eq("client_id", client.id).eq("active", true).order("sort"),
    getBrand(client.id),
  ]);
  if (!survey) notFound();
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const base = `/c/${slug}/nps/pesquisas/${id}`;
  const hidden = <><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} /></>;
  const statusHidden = <>{hidden}<input type="hidden" name="back" value="editor" /></>;
  const touchpointName = new Map((touchpoints ?? []).map((t) => [t.id, t.name]));
  const isDraft = survey.status === "rascunho";
  const title = isDraft ? "Nova pesquisa" : survey.name;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        crumbs={[{ label: "Pesquisas", href: `/c/${slug}/nps/pesquisas` }, { label: title }]}
        title={title}
        pill={<Pill tone={STATUS_TONE[survey.status]}>{STATUS_LABEL[survey.status]}</Pill>}
        actions={
          <div className="flex items-center gap-2">
            <a href={`/p/${survey.token}?preview=1`} target="_blank" rel="noreferrer" className={ghostButtonClass}>Visualizar como cliente</a>
            {!isDraft && <Link href={`${base}/compartilhar`} className={ghostButtonClass}>Compartilhar</Link>}
            {!isDraft && <Link href={`${base}/resultados`} className={ghostButtonClass}>Resultados</Link>}
            {/* Submete o formulário de configurações (form="survey-settings"): publica com o que está digitado, sem perder nada. */}
            {isDraft && <button form="survey-settings" formAction={publishSurvey} className="flex items-center gap-1.5 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-black"><RocketIcon /> Publicar pesquisa</button>}
            {survey.status === "ativa" && <form action={setSurveyStatus}>{statusHidden}<input type="hidden" name="status" value="encerrada" /><button className={ghostButtonClass}>Encerrar</button></form>}
            {(survey.status === "encerrada" || survey.status === "arquivada") && <form action={setSurveyStatus}>{statusHidden}<input type="hidden" name="status" value="ativa" /><button className={ghostButtonClass}>Reabrir</button></form>}
            {survey.status !== "arquivada" && (
              <details className="group relative">
                <summary className="flex size-8 cursor-pointer list-none items-center justify-center rounded-lg border border-line text-muted hover:bg-ground hover:text-ink [&::-webkit-details-marker]:hidden" title="Mais ações">⋯</summary>
                <div className="absolute right-0 z-10 mt-1 w-40 overflow-hidden rounded-lg border border-line bg-surface py-1 text-xs shadow-lg">
                  <form action={setSurveyStatus}>{statusHidden}<input type="hidden" name="status" value="arquivada" /><button className="w-full px-3 py-1.5 text-left text-bad hover:bg-ground">Arquivar</button></form>
                </div>
              </details>
            )}
          </div>
        }
      />
      <Notice message={aviso} />
      {isDraft && (
        <Notice tone="brand">Esta pesquisa ainda é um rascunho: monte as perguntas e, quando estiver pronta, publique. Enquanto estiver em rascunho, ela não aceita respostas nem pode ser enviada.</Notice>
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="flex flex-col gap-4">
          <Card>
            <form id="survey-settings" action={saveSurveySettings} className="flex flex-col gap-3">
              {hidden}
              <Field label="Nome da pesquisa"><input name="name" defaultValue={survey.name} maxLength={120} required className={inputClass} /></Field>
              <Field label="Descrição (opcional)"><textarea name="description" rows={2} maxLength={500} defaultValue={survey.description ?? ""} className={inputClass} /></Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Field label="Modo">
                  <div className="flex w-fit overflow-hidden rounded-lg border border-line p-0.5 text-sm">
                    <label><input type="radio" name="mode" value="identificada" defaultChecked={survey.mode !== "anonima"} className="peer sr-only" /><span className="block cursor-pointer whitespace-nowrap rounded-md px-3 py-1.5 text-center text-muted peer-checked:bg-ink peer-checked:font-medium peer-checked:text-white">Identificada</span></label>
                    <label><input type="radio" name="mode" value="anonima" defaultChecked={survey.mode === "anonima"} className="peer sr-only" /><span className="block cursor-pointer whitespace-nowrap rounded-md px-3 py-1.5 text-center text-muted peer-checked:bg-ink peer-checked:font-medium peer-checked:text-white">Anônima</span></label>
                  </div>
                </Field>
                <Field label="Data de início">
                  {/* Sem agendamento de início: a pesquisa passa a aceitar resposta assim que é publicada.
                      Mostra a data de criação só como referência (desabilitado — não existe coluna pra editar isso). */}
                  <input type="date" disabled defaultValue={toDate(survey.created_at)} className={`${inputClass} opacity-60`} />
                </Field>
                <Field label="Encerramento (opcional)"><input type="date" name="expires_at" defaultValue={survey.expires_at ? toDate(survey.expires_at) : ""} className={inputClass} /></Field>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Field label="Limite de respostas (opcional)"><input type="number" name="max_responses" min={1} defaultValue={survey.max_responses ?? ""} className={inputClass} /></Field>
              </div>
              {/* Não está nos protótipos (que não mostram essa tela com o texto final já configurado), mas o
                  banco exige um texto de agradecimento — preservado aqui, numa linha própria, pra não competir
                  com o layout de campos que veio do protótipo. */}
              <Field label="Texto de agradecimento"><input name="thank_you_text" maxLength={300} defaultValue={survey.thank_you_text} required className={inputClass} /></Field>
              <button className={`self-end rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium hover:bg-ground`}>Salvar alterações</button>
            </form>
          </Card>

          <Card title="Perguntas" note={`${(questions ?? []).length} ${plural((questions ?? []).length, "pergunta", "perguntas")}`}>
            <div className="flex flex-col gap-3">
              {/* key: a ordem interna do arrastar-e-soltar vive em useState (só roda uma vez na montagem); sem
                  essa key, adicionar/duplicar/remover pergunta troca os dados mas reaproveita a mesma instância
                  do componente (mesma posição na árvore, navegação do lado do cliente após o redirect da
                  action) e a lista fica presa no estado antigo — foi assim que "Nenhuma pergunta ainda" ficou
                  visível mesmo depois de aplicar um modelo. A key muda sempre que a lista de ids muda, forçando
                  remontar com os dados novos. */}
              <SurveyQuestionsOrder key={(questions ?? []).map((q) => q.id).join("-")} slug={slug} surveyId={id} items={questions ?? []}>
                {(questions ?? []).map((q) => (
                  <SurveyQuestionRow
                    key={q.id}
                    typeLabel={SHORT_TYPE[q.type] ?? q.type}
                    required={q.required}
                    touchpointLabel={q.touchpoint_id ? touchpointName.get(q.touchpoint_id) : null}
                    text={q.text}
                    options={(q.options as string[] | null) ?? []}
                    duplicateForm={<form action={duplicateQuestion}>{hidden}<input type="hidden" name="question_id" value={q.id} /><button title="Duplicar" className="flex size-7 items-center justify-center rounded-lg hover:bg-ground hover:text-ink"><DuplicateIcon /></button></form>}
                    deleteForm={<form action={removeQuestion}>{hidden}<input type="hidden" name="question_id" value={q.id} /><button title="Remover" className="flex size-7 items-center justify-center rounded-lg hover:bg-bad-soft hover:text-bad"><TrashIcon /></button></form>}
                    editForm={
                      <form action={updateQuestion} className="flex flex-col gap-2">
                        {hidden}<input type="hidden" name="question_id" value={q.id} />
                        <div className="flex flex-wrap items-center gap-2">
                          <select name="type" defaultValue={q.type} className={`${inputClass} w-auto`}>{QUESTION_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
                          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" name="required" value="true" defaultChecked={q.required} /> Obrigatória</label>
                          {(touchpoints ?? []).length > 0 && (
                            <select name="touchpoint_id" defaultValue={q.touchpoint_id ?? ""} className={`${inputClass} w-auto`}>
                              <option value="">Sem ponto de contato</option>
                              {(touchpoints ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                          )}
                        </div>
                        <input name="text" defaultValue={q.text} maxLength={300} required className={inputClass} />
                        <textarea name="options" rows={3} defaultValue={(q.options as string[] | null)?.join("\n") ?? ""} placeholder="Opções (uma por linha) — só usadas em escolha única ou múltiplas respostas" className={inputClass} />
                        <button className="self-start rounded-lg border border-line bg-surface px-3 py-1.5 text-xs hover:bg-ground">Salvar pergunta</button>
                      </form>
                    }
                  />
                ))}
              </SurveyQuestionsOrder>
              {!(questions ?? []).length && (
                <div className="flex flex-col gap-3 rounded-lg border border-dashed border-line p-4 text-sm text-muted">
                  <p>Nenhuma pergunta ainda. Comece do zero (abaixo) ou use um modelo pronto:</p>
                  <div className="flex flex-wrap gap-2">
                    {SURVEY_TEMPLATES.map((t) => (
                      <form action={applyTemplate} key={t.key}>{hidden}<input type="hidden" name="template" value={t.key} /><button className={ghostButtonClass}>{t.label}</button></form>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <details className="group mt-4 rounded-xl border border-dashed border-line">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2.5 text-sm font-medium text-accent [&::-webkit-details-marker]:hidden"><PlusIcon /> Adicionar pergunta</summary>
              <form action={addQuestion} className="flex flex-col gap-2 border-t border-line p-3">
                {hidden}
                <div className="flex flex-wrap items-center gap-2">
                  <select name="type" defaultValue="nps" className={`${inputClass} w-auto`}>{QUESTION_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
                  <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" name="required" value="true" /> Obrigatória</label>
                  {(touchpoints ?? []).length > 0 && (
                    <select name="touchpoint_id" defaultValue="" className={`${inputClass} w-auto`}>
                      <option value="">Sem ponto de contato</option>
                      {(touchpoints ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  )}
                </div>
                <input name="text" maxLength={300} required placeholder="Texto da pergunta" className={inputClass} />
                <textarea name="options" rows={3} placeholder={"Opções (uma por linha) — só para escolha única ou múltiplas respostas"} className={inputClass} />
                <button className="self-start rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-black">Adicionar pergunta</button>
              </form>
            </details>
          </Card>
          {survey.mode === "anonima" && survey.status === "ativa" && (
            <p className="text-xs text-muted">Link público: <code className="rounded bg-ground px-1.5 py-0.5">{site}/p/{survey.token}</code> — use a aba Compartilhar para copiar, gerar QR Code ou baixar o material de divulgação.</p>
          )}
        </div>

        <div className="flex flex-col gap-2 lg:sticky lg:top-4">
          <span className="text-sm font-semibold">Como o cliente verá</span>
          <PhonePreview name={client.name} question={(questions ?? [])[0] ?? null} total={(questions ?? []).length} brandStyle={brandVars(brand)} />
        </div>
      </div>
    </div>
  );
}

type PreviewQuestion = { type: string; text: string; options: unknown; required: boolean };

// Preview estático (não digita ao vivo — usa o que já está salvo) da primeira pergunta, com a mesma cara da
// pesquisa pública de verdade (/p/[token]): cores da marca da empresa (brandVars) e grade 0–10 em duas linhas.
function PhonePreview({ name, question, total, brandStyle }: { name: string; question: PreviewQuestion | null; total: number; brandStyle: React.CSSProperties }) {
  return (
    <div className="flex min-h-[380px] w-full max-w-[230px] flex-col rounded-[28px] border-[6px] border-ink bg-white p-4 shadow-sm" style={brandStyle}>
      <div className="flex flex-1 flex-col gap-3" style={{ color: "var(--b-dark)" }}>
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide">
            <span className="size-3 rounded-full" style={{ background: "var(--b-primary)" }} aria-hidden /> {name}
          </span>
          {total > 1 && (
            <span className="flex items-center gap-0.5" aria-hidden>
              {Array.from({ length: Math.min(total, 5) }, (_, i) => <span key={i} className="size-1 rounded-full" style={{ background: i === 0 ? "var(--b-primary)" : "rgba(0,0,0,.15)" }} />)}
            </span>
          )}
        </div>
        {!question ? (
          <p className="py-6 text-center text-xs text-muted">Adicione a primeira pergunta para ver o preview aqui.</p>
        ) : (
          <PreviewQuestionBody q={question} />
        )}
        <button disabled className="mt-auto rounded-xl py-2.5 text-xs font-semibold text-white opacity-60" style={{ background: "var(--b-primary)" }}>{total <= 1 ? "Enviar" : "Continuar"}</button>
      </div>
    </div>
  );
}

function PreviewQuestionBody({ q }: { q: PreviewQuestion }) {
  if (q.type === "nps" || q.type === "escala_1_5") {
    const n = q.type === "nps" ? 11 : 5;
    const start = q.type === "nps" ? 0 : 1;
    const zone = (v: number) => (q.type === "escala_1_5" ? "border-line" : v <= 6 ? "border-bad/30" : v <= 8 ? "border-warn/30" : "border-ok/30");
    return (
      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium">{q.text}</span>
        <div className={`grid gap-1 ${q.type === "nps" ? "grid-cols-6" : "grid-cols-5"}`}>
          {Array.from({ length: n }, (_, i) => start + i).map((v) => (
            <span key={v} className={`grid h-6 place-items-center rounded border text-[10px] font-medium ${zone(v)}`}>{v}</span>
          ))}
        </div>
        {q.type === "nps" && <div className="flex justify-between text-[9px] text-muted"><span>Pouco provável</span><span>Muito provável</span></div>}
      </div>
    );
  }
  if (q.type === "sim_nao") {
    return (
      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium">{q.text}</span>
        <div className="flex gap-2">
          <span className="flex-1 rounded-lg border border-line py-1.5 text-center text-[11px]">Sim</span>
          <span className="flex-1 rounded-lg border border-line py-1.5 text-center text-[11px]">Não</span>
        </div>
      </div>
    );
  }
  if (q.type === "escolha_unica" || q.type === "multipla_escolha") {
    return (
      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium">{q.text}</span>
        <div className="flex flex-col gap-1.5">
          {((q.options as string[] | null) ?? []).slice(0, 4).map((opt) => (
            <span key={opt} className="rounded-lg border border-line px-2.5 py-1.5 text-[11px]">{opt}</span>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium">{q.text}</span>
      <span className="h-14 rounded-lg border border-line bg-ground" />
    </div>
  );
}
