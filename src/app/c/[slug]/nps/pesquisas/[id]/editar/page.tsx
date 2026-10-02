import Link from "next/link";
import { notFound } from "next/navigation";
import { addQuestion, removeQuestion, saveSurveySettings, setSurveyStatus, updateQuestion } from "../../actions";
import { SurveyQuestionsOrder } from "@/components/survey-questions-order";
import { Card, Field, NoAccess, Notice, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { QUESTION_TYPES } from "@/lib/survey-rules";
import { createClient } from "@/lib/supabase/server";

const STATUS_LABEL: Record<string, string> = { rascunho: "Rascunho", ativa: "Ativa", encerrada: "Encerrada", arquivada: "Arquivada" };
const STATUS_TONE: Record<string, "brand" | "ok" | "warn" | "muted"> = { rascunho: "brand", ativa: "ok", encerrada: "warn", arquivada: "muted" };
const toLocal = (iso: string | null) => (iso ? new Date(iso).toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 16) : "");

// Criador de pesquisa: configurações + perguntas (adicionar/editar/remover/reordenar). Pesquisas é extensão
// do NPS — reaproveita Card/Field/Notice e o padrão de formulários por linha já usado em Automações/Campanhas.
export default async function EditSurveyPage({ params, searchParams }: PageProps<"/c/[slug]/nps/pesquisas/[id]/editar">) {
  const { slug, id } = await params;
  const { aviso } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Pesquisas (NPS)" />;
  const supabase = await createClient();
  const [{ data: survey }, { data: questions }, { data: touchpoints }] = await Promise.all([
    supabase.from("surveys").select("id, name, description, mode, status, thank_you_text, expires_at, max_responses, token").eq("id", id).eq("client_id", client.id).maybeSingle(),
    supabase.from("survey_questions").select("id, type, text, options, touchpoint_id, required, sort").eq("survey_id", id).eq("client_id", client.id).order("sort"),
    supabase.from("nps_touchpoints").select("id, name").eq("client_id", client.id).eq("active", true).order("sort"),
  ]);
  if (!survey) notFound();
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const base = `/c/${slug}/nps/pesquisas/${id}`;
  const hidden = <><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} /></>;
  const statusHidden = <>{hidden}<input type="hidden" name="back" value="editor" /></>;

  return (
    <div className="flex flex-col gap-5">
      <nav className="flex gap-2 text-sm">
        <Link href={`/c/${slug}/nps`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Visão geral</Link>
        <Link href={`/c/${slug}/nps/pesquisas`} className="rounded-lg bg-ink px-3 py-1.5 font-medium text-white">Pesquisas</Link>
        <Link href={`/c/${slug}/nps/respostas`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Respostas</Link>
      </nav>
      <Notice message={aviso} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col">
          <Link href={`/c/${slug}/nps/pesquisas`} className="text-xs text-muted hover:text-accent">← Todas as pesquisas</Link>
          <h2 className="font-display text-xl font-semibold">{survey.name}</h2>
        </div>
        <div className="flex items-center gap-2">
          <Pill tone={STATUS_TONE[survey.status]}>{STATUS_LABEL[survey.status]}</Pill>
          <a href={`/p/${survey.token}?preview=1`} target="_blank" rel="noreferrer" className={ghostButtonClass}>👁 Visualizar como cliente</a>
          <Link href={`${base}/compartilhar`} className={ghostButtonClass}>Compartilhar</Link>
          <Link href={`${base}/resultados`} className={ghostButtonClass}>Resultados</Link>
        </div>
      </div>
      {survey.status === "rascunho" && (
        <Notice tone="brand">Esta pesquisa ainda é um rascunho: monte as perguntas, veja o preview e, quando estiver pronta, publique no card “Status” ao lado. Enquanto estiver em rascunho, ela não aceita respostas nem pode ser enviada.</Notice>
      )}

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1fr_380px]">
        <Card title="Perguntas" note={`${(questions ?? []).length} pergunta(s) · modo ${survey.mode === "anonima" ? "anônimo" : "identificado"}`}>
          <div className="flex flex-col gap-3">
            <SurveyQuestionsOrder slug={slug} surveyId={id} items={questions ?? []}>
              {(questions ?? []).map((q) => (
                <form key={q.id} action={updateQuestion} className="flex flex-col gap-2 rounded-xl border border-line p-3">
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
                  {/* Sempre visível (mesmo se o tipo atual não usa opções): o <select> acima não é reativo sem
                      JavaScript, então quem troca o tipo pra "escolha única"/"múltiplas" precisa poder digitar
                      as opções já nesta mesma tela, sem precisar salvar primeiro pra elas aparecerem. */}
                  <textarea name="options" rows={3} defaultValue={(q.options as string[] | null)?.join("\n") ?? ""} placeholder="Opções (uma por linha) — só usadas em escolha única ou múltiplas respostas" className={inputClass} />
                  <div className="flex gap-2">
                    <button className="rounded-lg border border-line px-3 py-1.5 text-xs hover:bg-ground">Salvar</button>
                    <button formAction={removeQuestion} className="rounded-lg px-3 py-1.5 text-xs text-muted hover:text-bad">Remover</button>
                  </div>
                </form>
              ))}
            </SurveyQuestionsOrder>
            {!(questions ?? []).length && <p className="text-sm text-muted">Nenhuma pergunta ainda. Adicione a primeira abaixo.</p>}
          </div>
          <form action={addQuestion} className="mt-4 flex flex-col gap-2 rounded-xl border border-dashed border-line p-3">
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
            <button className={`${buttonClass} self-start`}>+ Adicionar pergunta</button>
          </form>
        </Card>

        <div className="flex flex-col gap-4">
          <Card title="Como o cliente vê" note="primeira pergunta">
            <PhonePreview name={survey.name} question={(questions ?? [])[0] ?? null} />
          </Card>
          <Card title="Configurações">
            <form action={saveSurveySettings} className="flex flex-col gap-3">
              {hidden}
              <Field label="Nome (só a equipe vê)"><input name="name" defaultValue={survey.name} maxLength={120} required className={inputClass} /></Field>
              <Field label="Descrição/instruções (opcional)"><textarea name="description" rows={2} maxLength={500} defaultValue={survey.description ?? ""} className={inputClass} /></Field>
              <Field label="Texto de agradecimento"><textarea name="thank_you_text" rows={2} maxLength={300} defaultValue={survey.thank_you_text} required className={inputClass} /></Field>
              <Field label="Encerrar automaticamente em (opcional)"><input type="datetime-local" name="expires_at" defaultValue={toLocal(survey.expires_at)} className={inputClass} /></Field>
              <Field label="Limite de respostas (opcional)"><input type="number" name="max_responses" min={1} defaultValue={survey.max_responses ?? ""} className={inputClass} /></Field>
              <button className={`${buttonClass} self-start`}>Salvar configurações</button>
            </form>
          </Card>
          <Card title="Status">
            <div className="flex flex-wrap gap-2">
              {survey.status === "rascunho" && <form action={setSurveyStatus}>{statusHidden}<input type="hidden" name="status" value="ativa" /><button className="rounded-lg bg-[#6C5CE0] px-4 py-2 text-sm font-medium text-white hover:bg-[#5A49CC]">📣 Publicar pesquisa</button></form>}
              {(survey.status === "encerrada" || survey.status === "arquivada") && <form action={setSurveyStatus}>{statusHidden}<input type="hidden" name="status" value="ativa" /><button className={ghostButtonClass}>Reabrir</button></form>}
              {survey.status === "ativa" && <form action={setSurveyStatus}>{statusHidden}<input type="hidden" name="status" value="encerrada" /><button className={ghostButtonClass}>Encerrar</button></form>}
              {survey.status !== "arquivada" && <form action={setSurveyStatus}>{statusHidden}<input type="hidden" name="status" value="arquivada" /><button className={`${ghostButtonClass} text-bad`}>Arquivar</button></form>}
            </div>
          </Card>
          {survey.mode === "anonima" && survey.status === "ativa" && (
            <p className="text-xs text-muted">Link público: <code className="rounded bg-ground px-1.5 py-0.5">{site}/p/{survey.token}</code> — use a aba Compartilhar para copiar, gerar QR Code ou baixar o material de divulgação.</p>
          )}
        </div>
      </div>
    </div>
  );
}

type PreviewQuestion = { type: string; text: string; options: unknown; required: boolean };

// Preview estático (não digita ao vivo — usa o que já está salvo) da primeira pergunta, no mesmo tratamento
// visual da pesquisa pública de verdade (/p/[token]): cor da escala 0–10 por faixa (detrator/passivo/promotor),
// pra decidir como fica sem precisar abrir "Visualizar como cliente" numa aba nova.
function PhonePreview({ name, question }: { name: string; question: PreviewQuestion | null }) {
  return (
    <div className="mx-auto w-full max-w-[230px] rounded-[28px] border-[6px] border-ink bg-white p-4 shadow-sm">
      <div className="flex flex-col gap-3">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">{name}</span>
        {!question ? (
          <p className="py-6 text-center text-xs text-muted">Adicione a primeira pergunta para ver o preview aqui.</p>
        ) : (
          <PreviewQuestionBody q={question} />
        )}
      </div>
    </div>
  );
}

function PreviewQuestionBody({ q }: { q: PreviewQuestion }) {
  if (q.type === "nps" || q.type === "escala_1_5") {
    const n = q.type === "nps" ? 11 : 5;
    const start = q.type === "nps" ? 0 : 1;
    const zone = (v: number) => (q.type === "escala_1_5" ? "border-line" : v <= 6 ? "border-bad/30" : v <= 8 ? "border-warn/30" : "border-ok/30");
    const max = start + n - 1;
    return (
      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium">{q.text}</span>
        <div className={`grid gap-1 ${q.type === "nps" ? "grid-cols-6" : "grid-cols-5"}`}>
          {Array.from({ length: n }, (_, i) => start + i).map((v) => (
            <span key={v} className={v === max ? "grid h-6 place-items-center rounded bg-[#6C5CE0] text-[10px] font-medium text-white" : `grid h-6 place-items-center rounded border text-[10px] font-medium ${zone(v)}`}>{v}</span>
          ))}
        </div>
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
