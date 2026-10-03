"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { type InterviewState, interviewAnswer, saveInterview, startInterview } from "@/app/c/[slug]/cerebro/actions";
import { buttonClass, ghostButtonClass } from "@/components/ui";
import type { Proposal } from "@/lib/interview";

type Bubble = { from: "naya" | "dono"; text: string; hint?: string };
type Draft = Proposal & { use: boolean };

// Entrevista do Cérebro: a Naya pergunta, o dono responde e aprova o que vai para o Cérebro.
export function BrainInterview({ slug, hasAI }: { slug: string; hasAI: boolean }) {
  const [state, setState] = useState<InterviewState | null>(null);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const skipped = useRef<string[]>([]);
  const [pending, start] = useTransition();
  const end = useRef<HTMLDivElement>(null);

  const ask = (s: InterviewState, lead?: string) => {
    setState(s);
    setBubbles((b) => [...b, s.question
      ? { from: "naya", text: `${lead ? `${lead}\n\n` : ""}${s.question.label}`, hint: s.question.hint }
      : { from: "naya", text: `${lead ? `${lead}\n\n` : ""}Pronto! Respondemos todas as perguntas 🎉 Você pode revisar tudo em Dados do negócio e testar em Testar.` }]);
  };
  const run = (job: () => Promise<void>) => start(async () => {
    setError(null);
    try { await job(); } catch (e) { setError(e instanceof Error ? e.message : "Algo deu errado. Tente de novo."); }
  });

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // a saudação aparece uma vez só
    started.current = true;
    run(async () => {
      const s = await startInterview({ slug });
      ask(s, s.answered === 0
        ? "Oi! Vou te fazer algumas perguntas sobre a empresa, uma de cada vez. Responda do seu jeito, como explicaria para uma atendente nova. Eu organizo e você aprova antes de salvar."
        : `Vamos continuar de onde paramos: já temos ${s.answered} de ${s.total} respostas.`);
    });
  }, [slug]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [bubbles, drafts]);

  function send() {
    const value = text.trim();
    const key = state?.question?.key;
    if (!value || !key || pending) return;
    setBubbles((b) => [...b, { from: "dono", text: value }]);
    setText("");
    run(async () => {
      const r = await interviewAnswer({ slug, key, text: value });
      setNote(r.note ?? null);
      setDrafts(r.proposals.map((p) => ({ ...p, use: true })));
    });
  }
  function save() {
    const answers = (drafts ?? []).filter((d) => d.use && d.answer.trim()).map(({ key, label, answer }) => ({ key, label, answer }));
    if (!answers.length) return;
    run(async () => {
      const s = await saveInterview({ slug, answers, skipped: skipped.current });
      setDrafts(null);
      setNote(null);
      ask(s, `Salvo no Cérebro ✓${answers.length > 1 ? ` (${answers.length} respostas de uma vez)` : ""}. A Naya já conhece ${s.score}% da empresa.`);
    });
  }
  function skip() {
    const key = state?.question?.key;
    if (!key) return;
    skipped.current = [...skipped.current.filter((k) => k !== key), key];
    setDrafts(null);
    run(async () => ask(await startInterview({ slug, skipped: skipped.current }), "Tudo bem, voltamos nessa depois."));
  }

  return (
    <div className="flex flex-col gap-3">
      {state && (
        <div className="flex items-center gap-3 text-sm">
          <span className="h-2 flex-1 rounded bg-ground"><span className="block h-2 rounded bg-accent transition-all" style={{ width: `${(state.answered / state.total) * 100}%` }} /></span>
          <span className="shrink-0 text-xs text-muted tabular-nums">{state.answered}/{state.total} respostas · {state.score}%</span>
        </div>
      )}
      <div className="flex max-h-[60vh] min-h-72 flex-col gap-3 overflow-y-auto rounded-xl bg-ground p-4">
        {bubbles.map((b, i) => (
          <div key={i} className={`flex max-w-[85%] flex-col gap-1 whitespace-pre-wrap rounded-2xl px-4 py-2 text-sm ${b.from === "naya" ? "self-start rounded-bl-sm border border-line bg-surface" : "self-end rounded-br-sm bg-accent text-white"}`}>
            {b.text}
            {b.hint && <span className="text-xs text-muted">{b.hint}</span>}
          </div>
        ))}
        {drafts && (
          <div className="flex flex-col gap-3 self-stretch rounded-xl border border-accent bg-surface p-4">
            <span className="text-sm font-semibold">{drafts.length > 1 ? "Entendi assim. Confira e ajuste antes de salvar:" : "Vai assim para o Cérebro. Pode ajustar:"}</span>
            {drafts.map((d, i) => (
              <label key={d.key} className="flex flex-col gap-1.5">
                <span className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={d.use} onChange={(e) => setDrafts((all) => all!.map((x, j) => (j === i ? { ...x, use: e.target.checked } : x)))} />
                  {d.label}
                </span>
                <textarea value={d.answer} rows={Math.min(8, Math.max(2, Math.ceil(d.answer.length / 70)))} onChange={(e) => setDrafts((all) => all!.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))}
                  className="rounded-lg border border-line bg-ground px-3 py-2 text-sm" />
              </label>
            ))}
            {note && <span className="text-xs text-muted">{note}</span>}
            <span className="flex flex-wrap gap-2">
              <button type="button" onClick={save} disabled={pending || !drafts.some((d) => d.use && d.answer.trim())} className={buttonClass}>Salvar no Cérebro</button>
              <button type="button" onClick={() => setDrafts(null)} disabled={pending} className={ghostButtonClass}>Responder de novo</button>
            </span>
          </div>
        )}
        {pending && <span className="self-start text-xs text-muted">{drafts === null && bubbles.at(-1)?.from === "dono" ? (hasAI ? "Organizando a sua resposta…" : "Preparando…") : "…"}</span>}
        <div ref={end} />
      </div>
      {error && <p className="text-sm text-bad">{error}</p>}
      {state?.question && !drafts && (
        <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex flex-col gap-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={4000} placeholder="Responda do seu jeito…" aria-label="Sua resposta"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            className="rounded-lg border border-line bg-surface px-3 py-2 text-sm" />
          <span className="flex flex-wrap items-center gap-2">
            <button disabled={pending || !text.trim()} className={buttonClass}>Enviar</button>
            <button type="button" onClick={skip} disabled={pending} className={ghostButtonClass}>Pular esta pergunta</button>
            <span className="text-xs text-muted">{hasAI ? "A IA organiza a sua resposta e encaixa o que servir para outras perguntas." : "Sem IA ligada: a resposta vai como você escrever (grátis)."}</span>
          </span>
        </form>
      )}
    </div>
  );
}
