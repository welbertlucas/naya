"use client";

import { useState, type ReactNode } from "react";

type Question = { id: string; type: string; text: string; description: string | null; options: string[] | null; required: boolean };

// Uma pergunta por tela (como nos protótipos), com bolinhas de progresso e "Continuar"/"Enviar" no rodapé —
// mas é só apresentação: todas as perguntas continuam no mesmo <form> (ver /p/[token]/page.tsx), só escondidas
// (hidden, não removidas) até chegar a vez delas, pra chegar inteiro no submit de sempre (submitSurveyResponse),
// sem mudar o contrato do servidor. "Voltar"/"Continuar" não recarregam nada — só trocam qual fica visível.
export function SurveyWizard({ questions, submitLabel, brand, greeting }: { questions: Question[]; submitLabel: string; brand?: ReactNode; greeting?: string | null }) {
  const [step, setStep] = useState(0);
  const [answered, setAnswered] = useState<Record<string, boolean>>({});
  const total = questions.length;
  const current = questions[step];
  const isLast = step === total - 1;
  const canContinue = !current || !current.required || !!answered[current.id];

  if (!total) return <p className="text-center text-sm opacity-70">Esta pesquisa ainda não tem perguntas.</p>;
  return (
    <div className="flex flex-1 flex-col gap-5">
      {/* Cabeçalho (marca à esquerda, progresso à direita) mora aqui porque o passo atual é estado do cliente. */}
      <header className="flex items-center justify-between gap-3">
        {brand}
        {total > 1 && (
          <span className="flex items-center gap-1" aria-label={`Pergunta ${step + 1} de ${total}`}>
            {questions.map((q, i) => (
              <span key={q.id} className="size-1.5 rounded-full transition-colors" style={{ background: i === step ? "var(--b-primary)" : "rgba(0,0,0,.15)" }} />
            ))}
          </span>
        )}
      </header>
      {greeting && step === 0 && <p className="-mt-3 text-sm opacity-70">{greeting}</p>}
      {questions.map((q, i) => (
        <div key={q.id} hidden={i !== step} onChange={() => setAnswered((a) => (a[q.id] ? a : { ...a, [q.id]: true }))}>
          <Question q={q} />
        </div>
      ))}
      <div className="mt-auto flex items-center gap-2 pt-2">
        {step > 0 && (
          <button type="button" onClick={() => setStep((s) => s - 1)} className="rounded-xl px-4 py-3 text-sm font-medium opacity-70">Voltar</button>
        )}
        {isLast ? (
          <button type="submit" disabled={!canContinue} className="flex-1 rounded-xl px-4 py-3 font-semibold text-white disabled:opacity-40" style={{ background: "var(--b-primary)" }}>{submitLabel}</button>
        ) : (
          <button type="button" disabled={!canContinue} onClick={() => setStep((s) => s + 1)} className="flex-1 rounded-xl px-4 py-3 font-semibold text-white disabled:opacity-40" style={{ background: "var(--b-primary)" }}>Continuar</button>
        )}
      </div>
    </div>
  );
}

function Question({ q }: { q: Question }) {
  const name = `q_${q.id}`;
  const req = q.required;
  const label = (
    <legend className="mb-2 text-xl font-bold leading-snug" style={{ fontFamily: "var(--b-font-h)" }}>{q.text}</legend>
  );
  if (q.type === "nps" || q.type === "escala_1_5") {
    const n = q.type === "nps" ? 11 : 5;
    const start = q.type === "nps" ? 0 : 1;
    // Faixa de cor (detrator/passivo/promotor) na borda não marcada: mesma leitura rápida da Visão geral do NPS.
    const zone = (v: number) => (q.type === "escala_1_5" ? "neutral" : v <= 6 ? "bad" : v <= 8 ? "warn" : "ok");
    const ZONE_BORDER: Record<string, string> = { bad: "border-bad/30", warn: "border-warn/30", ok: "border-ok/30", neutral: "border-line" };
    return (
      <fieldset className="flex flex-col gap-3">
        {label}
        {q.description && <p className="-mt-2 mb-1 text-sm opacity-70">{q.description}</p>}
        {/* 6 por linha (0–5 / 6–10 no NPS): mesma grade dos protótipos, melhor pro polegar no celular do que 11 numa linha só. */}
        <div className={`grid gap-1.5 ${q.type === "nps" ? "grid-cols-6" : "grid-cols-5"}`}>
          {Array.from({ length: n }, (_, i) => start + i).map((v) => (
            <label key={v} className="cursor-pointer">
              <input type="radio" name={name} value={v} required={req} className="peer sr-only" />
              <span className={`grid h-11 place-items-center rounded-lg border text-sm font-medium peer-checked:border-transparent peer-checked:bg-[var(--b-primary)] peer-checked:text-white ${ZONE_BORDER[zone(v)]}`}>{v}</span>
            </label>
          ))}
        </div>
        {q.type === "nps" && (
          <div className="flex justify-between text-xs opacity-60"><span>Pouco provável</span><span>Muito provável</span></div>
        )}
      </fieldset>
    );
  }
  if (q.type === "sim_nao") {
    return (
      <fieldset className="flex flex-col gap-3">
        {label}
        <div className="flex gap-3">
          {[["true", "Sim"], ["false", "Não"]].map(([v, l]) => (
            <label key={v} className="flex flex-1 cursor-pointer items-center justify-center rounded-xl border border-line py-3 text-sm font-medium has-[:checked]:border-transparent has-[:checked]:bg-[var(--b-primary)] has-[:checked]:text-white">
              <input type="radio" name={name} value={v} required={req} className="sr-only" />{l}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  if (q.type === "escolha_unica" || q.type === "multipla_escolha") {
    const multi = q.type === "multipla_escolha";
    return (
      <fieldset className="flex flex-col gap-3">
        {label}
        <div className="flex flex-col gap-2">
          {(q.options ?? []).map((opt) => (
            <label key={opt} className="flex cursor-pointer items-center gap-2 rounded-xl border border-line px-3 py-3 text-sm has-[:checked]:border-[var(--b-primary)] has-[:checked]:bg-[var(--b-light)]">
              <input type={multi ? "checkbox" : "radio"} name={name} value={opt} required={req && !multi} />{opt}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <label className="flex flex-col gap-2 text-sm">
      <span className="text-xl font-bold leading-snug text-[var(--b-dark)]" style={{ fontFamily: "var(--b-font-h)" }}>{q.text}</span>
      {q.description && <span className="text-sm opacity-70">{q.description}</span>}
      <textarea name={name} rows={5} maxLength={1000} required={req} className="rounded-lg border border-black/15 px-3 py-2 text-base" />
    </label>
  );
}
