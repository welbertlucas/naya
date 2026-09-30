"use client";

import { useActionState, useState } from "react";
import { type ArtPromptState, generateArtPrompt } from "@/app/c/[slug]/campanhas/artes/actions";
import { CopyButton } from "@/components/copy-button";
import { SparkleIcon } from "@/components/ui";

// Não gera a foto: escreve, com a IA conectada da empresa, um prompt pronto para colar num gerador de
// imagens por fora (ChatGPT, Gemini, etc.). Depois é só baixar a foto e usar "Anexar imagem" ao lado.
export function ArtPromptForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState<ArtPromptState, FormData>(generateArtPrompt, null);
  const [prompt, setPrompt] = useState("");
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      <span className="text-xs text-muted">Ou peça à IA um texto para gerar a foto em outra ferramenta (ChatGPT, Gemini etc.):</span>
      <form action={action} className="flex flex-col gap-2">
        <input type="hidden" name="slug" value={slug} />
        <textarea name="prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={2} maxLength={1500} required
          placeholder="Ex.: ambiente de spa relaxante, com velas e toalhas brancas"
          className="rounded-lg border border-line bg-ground px-3 py-2 text-sm" />
        <button disabled={pending} className="flex w-fit items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-xs font-medium hover:border-accent hover:text-accent disabled:opacity-60">
          <SparkleIcon /> {pending ? "Gerando…" : "Gerar prompt com IA"}
        </button>
      </form>
      {state?.error && <p className="text-xs text-bad">{state.error}</p>}
      {state?.text && (
        <div className="flex flex-col gap-1.5 rounded-lg bg-ground p-3">
          <p className="whitespace-pre-wrap font-mono text-xs">{state.text}</p>
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton text={state.text} label="Copiar prompt" />
            <span className="text-xs text-muted">Cole num gerador de imagens, baixe o resultado e depois use “Anexar imagem”.</span>
          </div>
        </div>
      )}
    </div>
  );
}
