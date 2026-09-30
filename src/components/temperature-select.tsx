"use client";

import { useState, useTransition } from "react";
import { setContactTemperature } from "@/app/c/[slug]/actions";

const OPTIONS: [string, string][] = [["", "Automática"], ["quente", "Quente"], ["morno", "Morno"], ["frio", "Frio"]];
const TONE: Record<string, string> = { quente: "text-bad", morno: "text-warn", frio: "text-accent-ink", "": "text-muted" };

// Temperatura do contato: em branco (Automática), a Naya calcula sozinha pelo histórico de conversas e
// agendamentos; escolher aqui fixa manualmente. Volta pro texto simples de antes ("Temperatura" + escolher ao lado).
export function TemperatureSelect({ slug, contactId, initial, canEdit }: { slug: string; contactId: string; initial: string | null; canEdit: boolean }) {
  const [value, setValue] = useState(initial ?? "");
  const [pending, start] = useTransition();
  if (!canEdit) return null;
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted" title="Automática: a Naya calcula sozinha pelo histórico. Escolher aqui fixa manualmente.">
      Temperatura
      <select value={value} disabled={pending}
        onChange={(e) => { const v = e.target.value; setValue(v); start(async () => { await setContactTemperature(slug, contactId, v); }); }}
        className={`rounded-md border border-line bg-surface px-1.5 py-0.5 text-xs font-medium ${TONE[value]}`}>
        {OPTIONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      </select>
    </label>
  );
}
