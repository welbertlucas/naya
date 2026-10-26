"use client";

import { useState } from "react";
import { inputClass } from "@/components/ui";
import { fold } from "@/lib/modalities";

// Seletor das sugestões: filtra por nome ou apelido (quem digita "Zumba" ou "CrossFit" encontra a modalidade). Só mostra e marca; quem grava é o servidor, ao enviar o formulário.
export type PickerItem = { key: string; name: string; aliases: string[]; hint: string; care: boolean };

export function BankPicker({ items, formId }: { items: PickerItem[]; formId: string }) {
  const [q, setQ] = useState("");
  const t = fold(q);
  const shown = (i: PickerItem) => !t || [i.name, ...i.aliases].some((x) => fold(x).includes(t));
  const count = items.filter(shown).length;
  return (
    <div className="flex flex-col gap-3">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar sugestão: Zumba, CrossFit, Pilates…" className={inputClass} aria-label="Buscar sugestão de modalidade" />
      {count === 0 && <p className="text-sm text-muted">Nenhuma sugestão com esse nome. Você pode criar uma modalidade própria abaixo.</p>}
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {items.map((i) => (
          <li key={i.key} hidden={!shown(i)}>
            <label className="flex h-full items-start gap-2 rounded-lg border border-line px-3 py-2 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
              <input type="checkbox" name="bank" value={i.key} form={formId} className="mt-1" />
              <span><strong className="font-medium">{i.name}</strong>{i.care ? <span className="text-xs text-muted"> · com cuidado</span> : null}<br /><span className="text-xs text-muted">{i.hint}</span></span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Dias da semana de uma aula, com atalhos ("Segunda a sexta", "Fim de semana", "Todos"). Só marca caixas; quem grava é o servidor ao enviar o formulário.
const DAYS: [number, string][] = [[1, "Seg"], [2, "Ter"], [3, "Qua"], [4, "Qui"], [5, "Sex"], [6, "Sáb"], [0, "Dom"]];
export function DaysPicker({ idPrefix }: { idPrefix: string }) {
  const set = (days: number[]) => document.querySelectorAll<HTMLInputElement>(`input[data-days="${idPrefix}"]`).forEach((c) => { c.checked = days.includes(Number(c.value)); });
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-xs text-muted">Dias da semana</legend>
      <div className="flex flex-wrap gap-1.5">
        {DAYS.map(([d, label]) => (
          <label key={d} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
            <input type="checkbox" name="day" value={d} data-days={idPrefix} /> {label}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        <button type="button" onClick={() => set([1, 2, 3, 4, 5])} className="text-muted underline-offset-2 hover:text-ink hover:underline">Segunda a sexta</button>
        <button type="button" onClick={() => set([6, 0])} className="text-muted underline-offset-2 hover:text-ink hover:underline">Fim de semana</button>
        <button type="button" onClick={() => set([0, 1, 2, 3, 4, 5, 6])} className="text-muted underline-offset-2 hover:text-ink hover:underline">Todos</button>
        <button type="button" onClick={() => set([])} className="text-muted underline-offset-2 hover:text-ink hover:underline">Limpar</button>
      </div>
    </fieldset>
  );
}
