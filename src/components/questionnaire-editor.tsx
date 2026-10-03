"use client";

import { useState } from "react";
import { saveQuestionnaire } from "@/app/c/[slug]/questionarios/actions";
import { buttonClass, Field, ghostButtonClass, inputClass } from "@/components/ui";
import { LEGAL_REVIEW_NOTE, QUESTION_TYPES, SAMPLE_ACCEPTANCE_TEXT, needsOptions, type Question, type QuestionType } from "@/lib/questionnaire-rules";

type Props = {
  slug: string; id: string; nextVersion: number;
  meta: { name: string; description: string; required: boolean; saude: boolean };
  draft: { title: string; intro: string; thankYou: string; questions: Question[]; acceptanceRequired: boolean; acceptanceText: string };
};
const newKey = () => `p-${Math.random().toString(36).slice(2, 10)}`;

// Editor do modelo + rascunho da próxima versão. Salvar guarda o rascunho; Publicar congela uma versão nova (as respostas antigas não mudam).
export function QuestionnaireEditor({ slug, id, nextVersion, meta, draft }: Props) {
  const [questions, setQuestions] = useState<Question[]>(draft.questions);
  const [saude, setSaude] = useState(meta.saude);
  const [acceptance, setAcceptance] = useState(draft.acceptanceRequired);
  const [acceptanceText, setAcceptanceText] = useState(draft.acceptanceText);
  const patch = (i: number, p: Partial<Question>) => setQuestions((qs) => qs.map((q, k) => (k === i ? { ...q, ...p } : q)));
  const move = (i: number, d: -1 | 1) => setQuestions((qs) => { const j = i + d; if (j < 0 || j >= qs.length) return qs; const c = [...qs]; [c[i], c[j]] = [c[j], c[i]]; return c; });

  return (
    <form action={saveQuestionnaire} className="flex flex-col gap-5">
      <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} />
      <input type="hidden" name="questions" value={JSON.stringify(questions)} />

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Field label="Nome (só a equipe vê)"><input name="name" required maxLength={120} defaultValue={meta.name} className={`${inputClass} w-full`} /></Field>
        <Field label="Descrição interna (opcional)"><input name="description" maxLength={500} defaultValue={meta.description} className={`${inputClass} w-full`} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="required" defaultChecked={meta.required} /> Obrigatório (pode gerar pendência no contato)</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="saude" checked={saude} onChange={(e) => setSaude(e.target.checked)} /> Contém dados de saúde (sensíveis)</label>
        {saude && <p className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn md:col-span-2">{LEGAL_REVIEW_NOTE}</p>}
      </div>

      <div className="flex flex-col gap-3 border-t border-line pt-4">
        <h3 className="font-display text-base font-semibold">O que o cliente vê <span className="text-xs font-normal text-muted">· rascunho da versão {nextVersion}</span></h3>
        <Field label="Título"><input name="title" maxLength={160} defaultValue={draft.title} className={`${inputClass} w-full`} placeholder="Ex.: Questionário de prontidão para atividade física" /></Field>
        <Field label="Texto de abertura (opcional)"><textarea name="intro" maxLength={1000} rows={2} defaultValue={draft.intro} className={`${inputClass} w-full`} /></Field>

        <ol className="flex flex-col gap-3">
          {questions.map((q, i) => (
            <li key={q.key} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted">{String(i + 1).padStart(2, "0")}</span>
                <select aria-label={`Tipo da pergunta ${i + 1}`} value={q.type} onChange={(e) => patch(i, { type: e.target.value as QuestionType, options: needsOptions(e.target.value) ? q.options : [] })} className={inputClass}>
                  {QUESTION_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                </select>
                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={q.required} onChange={(e) => patch(i, { required: e.target.checked })} /> Obrigatória</label>
                <span className="ml-auto flex gap-1">
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Subir" className={`${ghostButtonClass} disabled:opacity-40`}>↑</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === questions.length - 1} aria-label="Descer" className={`${ghostButtonClass} disabled:opacity-40`}>↓</button>
                  <button type="button" onClick={() => setQuestions((qs) => qs.filter((_, k) => k !== i))} className="rounded-lg border border-line px-3 py-1.5 text-sm text-bad hover:bg-bad-soft">Remover</button>
                </span>
              </div>
              <input value={q.text} onChange={(e) => patch(i, { text: e.target.value })} maxLength={300} placeholder="Pergunta" aria-label={`Texto da pergunta ${i + 1}`} className={`${inputClass} w-full`} />
              <input value={q.description} onChange={(e) => patch(i, { description: e.target.value })} maxLength={300} placeholder="Explicação (opcional)" aria-label={`Explicação da pergunta ${i + 1}`} className={`${inputClass} w-full text-xs`} />
              {needsOptions(q.type) && (
                <textarea value={q.options.join("\n")} onChange={(e) => patch(i, { options: e.target.value.split("\n") })} rows={3} placeholder="Uma opção por linha (mínimo 2)" aria-label={`Opções da pergunta ${i + 1}`} className={`${inputClass} w-full`} />
              )}
            </li>
          ))}
        </ol>
        <button type="button" onClick={() => setQuestions((qs) => [...qs, { key: newKey(), type: "texto_curto", text: "", description: "", options: [], required: false }])} className={`${ghostButtonClass} self-start`}>+ Adicionar pergunta</button>

        <Field label="Mensagem depois de responder"><input name="thank_you_text" maxLength={300} defaultValue={draft.thankYou} className={`${inputClass} w-full`} /></Field>
      </div>

      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name="acceptance_required" checked={acceptance} onChange={(e) => setAcceptance(e.target.checked)} /> Pedir aceite de uma declaração antes de enviar</label>
        {acceptance && (
          <>
            <textarea name="acceptance_text" value={acceptanceText} onChange={(e) => setAcceptanceText(e.target.value)} rows={4} maxLength={3000} className={`${inputClass} w-full`} aria-label="Texto do aceite" />
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
              <button type="button" onClick={() => setAcceptanceText(SAMPLE_ACCEPTANCE_TEXT)} className="text-accent hover:underline">Usar o texto de exemplo</button>
              <span>O texto é seu: edite como quiser. O aceite fica guardado com o texto exato, a data, o IP e o dispositivo. Não equivale a assinatura eletrônica qualificada. {LEGAL_REVIEW_NOTE}</span>
            </div>
          </>
        )}
        {!acceptance && <input type="hidden" name="acceptance_text" value="" />}
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <button name="publicar" value="0" className={ghostButtonClass}>Salvar rascunho</button>
        <button name="publicar" value="1" className={buttonClass}>Publicar versão {nextVersion}</button>
        <span className="text-xs text-muted">Publicar congela esta versão. Quem já respondeu continua ligado à versão que viu.</span>
      </div>
    </form>
  );
}
