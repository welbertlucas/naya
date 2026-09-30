"use client";

import { useState, useTransition } from "react";
import { generateMeetingMinutes } from "@/app/c/[slug]/relatorios/actions";
import { SparkleIcon } from "@/components/ui";
import { MEETING_MINUTES_TEMPLATE } from "@/lib/meeting-minutes";

// Ata de reunião: obrigatória para gerar o relatório. Vem com um modelo pronto (editável) e um botão que
// pede para a IA conectada da empresa organizar anotações soltas dentro desse mesmo modelo.
export function MeetingMinutesField({ slug, initial }: { slug: string; initial: string }) {
  const [text, setText] = useState(initial || MEETING_MINUTES_TEMPLATE);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  const generate = () => {
    setError("");
    start(async () => {
      const r = await generateMeetingMinutes(slug, text);
      if (r.text) setText(r.text);
      else setError(r.error ?? "Não foi possível gerar agora.");
    });
  };

  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-display text-lg font-semibold">Ata de reunião</span>
        <button type="button" onClick={generate} disabled={pending}
          className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:border-accent hover:text-accent disabled:opacity-60">
          <SparkleIcon /> {pending ? "Organizando…" : "Organizar com IA"}
        </button>
      </span>
      <textarea name="obs" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} rows={9} required
        placeholder="Escreva ou cole as anotações da reunião…"
        className="rounded-lg border border-line bg-ground px-3 py-2 font-mono text-xs leading-relaxed" />
      {error && <span className="text-xs text-bad">{error}</span>}
      <span className="text-xs text-muted">Obrigatório para gerar o relatório. Escreva livremente (ou cole anotações soltas) e clique em “Organizar com IA” para arrumar dentro do modelo.</span>
    </label>
  );
}
