"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { createArt } from "@/app/c/[slug]/campanhas/artes/actions";
import { SparkleIcon } from "@/components/ui";
import { PLACEMENTS, PRESETS, TEMPLATES } from "@/lib/arts";

function Submit() {
  const { pending } = useFormStatus();
  return <button disabled={pending} className="flex items-center gap-1.5 rounded-lg bg-accent px-5 py-2.5 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-60"><SparkleIcon /> {pending ? "Criando…" : "Criar arte"}</button>;
}

// Pedido da arte: sobre o que é, onde vai ser usada e (opcional) o modelo.
export function ArtCreateForm({ slug }: { slug: string }) {
  const [prompt, setPrompt] = useState("");
  return (
    <form action={createArt} className="flex flex-col gap-4">
      <input type="hidden" name="slug" value={slug} />
      <div className="flex flex-wrap gap-2">
        <span className="text-xs text-muted">Atalhos:</span>
        {PRESETS.map((p) => <button key={p.key} type="button" onClick={() => setPrompt(p.prompt)} className="rounded-full border border-line px-3 py-1 text-xs hover:border-accent hover:text-accent">{p.label}</button>)}
      </div>
      <label className="flex flex-col gap-1 text-sm font-medium">Sobre o que é a arte?
        <textarea name="prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} required rows={3} maxLength={1500}
          placeholder="Ex.: promoção de limpeza de pele para o Dia das Mães, de R$ 220 por R$ 149, até domingo. Chamada para agendar pelo WhatsApp."
          className="rounded-lg border border-line bg-ground px-3 py-2 text-sm font-normal" />
      </label>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Onde vai ser usada?</legend>
        <div className="flex flex-wrap gap-2">
          {Object.entries(PLACEMENTS).map(([k, p]) => (
            <label key={k} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
              <input type="checkbox" name="placements" value={k} defaultChecked={k === "instagram_feed" || k === "whatsapp_campanha"} className="accent-accent" /> {p.label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1 text-sm font-medium">Modelo
        <select name="template" defaultValue="" className="max-w-xs rounded-lg border border-line bg-ground px-3 py-2 text-sm font-normal">
          <option value="">Destaque (padrão)</option>
          {Object.entries(TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Submit />
        <span className="text-xs text-muted">O sistema monta os textos da arte e as legendas de cada canal a partir do pedido (sem custo). Depois você ajusta tudo no editor.</span>
      </div>
    </form>
  );
}
