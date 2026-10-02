"use client";

import { useState, useTransition } from "react";
import { previewVoice, type VoicePreviewState } from "@/app/c/[slug]/configuracoes/actions";

// Toca uma frase curta com a voz da Naya, para a pessoa ouvir antes de ligar "Responder em áudio".
// Fica dentro do formulário "Salvar inteligência artificial": por isso NÃO pode ser um <form> (formulário dentro de
// formulário é inválido em HTML e o clique nunca chegava ao servidor). É um botão comum que chama a ação direto.
export function VoicePreviewButton({ slug }: { slug: string }) {
  const [state, setState] = useState<VoicePreviewState>(null);
  const [pending, start] = useTransition();
  const play = () => start(async () => {
    const data = new FormData();
    data.set("slug", slug);
    setState(await previewVoice(null, data));
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={play} disabled={pending} className="rounded-lg border border-line px-3 py-1.5 text-xs hover:border-accent hover:text-accent disabled:opacity-60">{pending ? "Gerando…" : "Ouvir a voz da Naya"}</button>
      {state?.error && <span className="text-xs text-bad" role="alert">{state.error}</span>}
      {state?.audioUrl && <audio key={state.audioUrl.length} src={state.audioUrl} controls autoPlay className="h-9" />}
    </div>
  );
}
