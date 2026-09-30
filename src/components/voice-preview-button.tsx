"use client";

import { useActionState } from "react";
import { previewVoice, type VoicePreviewState } from "@/app/c/[slug]/configuracoes/actions";

// Toca uma frase curta com a voz da Naya, para a pessoa ouvir antes de ligar "Responder em áudio".
export function VoicePreviewButton({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState<VoicePreviewState, FormData>(previewVoice, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="slug" value={slug} />
      <button disabled={pending} className="rounded-lg border border-line px-3 py-1.5 text-xs hover:border-accent hover:text-accent disabled:opacity-60">{pending ? "Gerando…" : "Ouvir a voz da Naya"}</button>
      {state?.error && <span className="text-xs text-bad">{state.error}</span>}
      {state?.audioUrl && <audio src={state.audioUrl} controls autoPlay className="h-9" />}
    </form>
  );
}
