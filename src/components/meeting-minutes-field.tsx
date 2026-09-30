"use client";

import { useState, useTransition } from "react";
import { generateMeetingMinutes } from "@/app/c/[slug]/relatorios/atas/actions";
import { SparkleIcon } from "@/components/ui";

// Corpo da ata (controlado pelo componente pai, que guarda o valor para criar ou salvar): um botão pede para a
// IA conectada da empresa organizar anotações soltas dentro do modelo já escrito no campo.
export function MeetingMinutesField({ slug, value, onChange, name = "conteudo" }: { slug: string; value: string; onChange: (v: string) => void; name?: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  const generate = () => {
    setError("");
    start(async () => {
      const r = await generateMeetingMinutes(slug, value);
      if (r.text) onChange(r.text);
      else setError(r.error ?? "Não foi possível gerar agora.");
    });
  };

  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">Ata</span>
        <button type="button" onClick={generate} disabled={pending}
          className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:border-accent hover:text-accent disabled:opacity-60">
          <SparkleIcon /> {pending ? "Organizando…" : "Organizar com IA"}
        </button>
      </span>
      <textarea name={name} value={value} onChange={(e) => onChange(e.target.value)} maxLength={6000} rows={12} required
        placeholder="Escreva ou cole as anotações da reunião…"
        className="rounded-lg border border-line bg-ground px-3 py-2 font-mono text-xs leading-relaxed" />
      {error && <span className="text-xs text-bad">{error}</span>}
      <span className="text-xs text-muted">Escreva livremente (ou cole anotações soltas) e clique em “Organizar com IA” para arrumar dentro do modelo.</span>
    </label>
  );
}
