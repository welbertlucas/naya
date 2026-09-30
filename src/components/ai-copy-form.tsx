"use client";

import { useActionState, useState } from "react";
import { type AiCopyState, generateAiCopy, saveCopy } from "@/app/c/[slug]/campanhas/legendas/actions";
import { CopyButton } from "@/components/copy-button";
import { SparkleIcon } from "@/components/ui";

// Pontos de partida: a pessoa clica, o texto preenche o campo e ela ajusta antes de pedir para a IA escrever.
const SUGGESTIONS = [
  "Cobrar o retorno de um cliente que sumiu há uns 2 meses, sem soar chato",
  "Responder com empatia quem reclamou da demora no atendimento",
  "Convidar o cliente a avaliar a gente no Google depois do atendimento",
  "Avisar que vamos precisar remarcar um horário por um imprevisto",
  "Mensagem de feliz aniversário para um cliente fiel",
  "Explicar uma promoção nova de um jeito animado, sem parecer forçado",
];

// Escrever com a IA conectada da empresa: a pessoa descreve o que precisa e recebe um texto pronto,
// em bom português, para revisar e mandar (ou salvar na biblioteca).
export function AiCopyForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState<AiCopyState, FormData>(generateAiCopy, null);
  const [prompt, setPrompt] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="slug" value={slug} />
        <div className="flex flex-wrap gap-2">
          <span className="text-xs text-muted">Para começar:</span>
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" onClick={() => setPrompt(s)} className="rounded-full border border-line px-3 py-1 text-xs hover:border-accent hover:text-accent">{s}</button>
          ))}
        </div>
        <textarea name="prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} required rows={5} maxLength={3000}
          placeholder="Descreva o que você precisa escrever (ou cole o texto a que está respondendo): para quem é, o assunto, o tom (formal, descontraído...) e qualquer detalhe importante."
          className="rounded-lg border border-line bg-ground px-3 py-2 text-sm" />
        <button disabled={pending} className="flex w-fit items-center gap-1.5 rounded-lg bg-accent px-5 py-2.5 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-60">
          <SparkleIcon /> {pending ? "Escrevendo…" : "Escrever com IA"}
        </button>
      </form>
      <p className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">A IA pode cometer erros. Por isso, lembre-se de conferir informações relevantes.</p>
      {state?.error && <p className="text-sm text-bad">{state.error}</p>}
      {state?.text && (
        <div className="flex flex-col gap-2 rounded-xl border border-line p-4">
          <p className="whitespace-pre-wrap text-sm">{state.text}</p>
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton text={state.text} label="Copiar" />
            <form action={saveCopy}>
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="objective" value="promocao" />
              <input type="hidden" name="channel" value="whatsapp" />
              <input type="hidden" name="title" value="Escrito com IA" />
              <input type="hidden" name="body" value={state.text} />
              <button className="rounded-lg border border-line px-3 py-1 text-xs hover:bg-ground">Salvar na biblioteca</button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
