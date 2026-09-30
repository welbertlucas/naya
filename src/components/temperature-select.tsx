"use client";

import { useState, useTransition } from "react";
import { setContactTemperature } from "@/app/c/[slug]/actions";

const OPTIONS: [string, string][] = [["", "Automática"], ["quente", "Quente"], ["morno", "Morno"], ["frio", "Frio"]];
const TONE: Record<string, string> = { quente: "text-bad", morno: "text-warn", frio: "text-accent-ink", "": "text-muted" };

function ThermometerIcon() {
  return <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M11.5 12.3V5a1.5 1.5 0 0 0-3 0v7.3a3 3 0 1 0 3 0Z" /></svg>;
}

// Temperatura do contato: em branco, a Naya calcula sozinha (conversas recentes, agendamento etc.); escolher aqui fixa manualmente.
export function TemperatureSelect({ slug, contactId, initial, canEdit }: { slug: string; contactId: string; initial: string | null; canEdit: boolean }) {
  const [value, setValue] = useState(initial ?? "");
  const [pending, start] = useTransition();
  if (!canEdit) return null;
  return (
    <label className="flex items-center gap-1 text-xs text-muted" title="Automática: a Naya calcula sozinha pelo histórico. Escolher aqui fixa manualmente.">
      <ThermometerIcon />
      <select value={value} disabled={pending}
        onChange={(e) => { const v = e.target.value; setValue(v); start(async () => { await setContactTemperature(slug, contactId, v); }); }}
        className={`rounded-md border border-line bg-surface px-1.5 py-0.5 text-xs ${TONE[value]}`}>
        {OPTIONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      </select>
    </label>
  );
}
