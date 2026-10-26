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
