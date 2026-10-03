"use client";

import { useEffect, useState } from "react";
import { listContactsForPicker, type PickerContact } from "@/app/c/[slug]/questionarios/actions";
import { Avatar, inputClass } from "@/components/ui";
import { formatBrPhone } from "@/lib/phone";

// Seletor de contatos: uma lista visual (foto, nome, telefone, e-mail) para escolher a pessoa certa sem errar. A busca fica DENTRO do seletor,
// como filtro. Já nasce preparado para seleção múltipla (value é uma lista de ids; com `multiple` cada clique marca e desmarca), embora hoje
// o envio de questionário use um contato por vez.
export function ContactPicker({ slug, value, onChange, multiple = false }: { slug: string; value: string[]; onChange: (ids: string[], picked: PickerContact[]) => void; multiple?: boolean }) {
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<PickerContact[] | null>(null);
  const [known, setKnown] = useState<Record<string, PickerContact>>({});

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      const list = await listContactsForPicker(slug, search);
      if (!alive) return;
      setRows(list);
      setKnown((k) => ({ ...k, ...Object.fromEntries(list.map((c) => [c.id, c])) }));
    }, search ? 250 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [slug, search]);

  const toggle = (c: PickerContact) => {
    const next = multiple ? (value.includes(c.id) ? value.filter((x) => x !== c.id) : [...value, c.id]) : [c.id];
    onChange(next, next.map((id) => known[id] ?? c));
  };

  return (
    <div className="flex flex-col gap-2">
      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filtrar por nome, telefone ou e-mail" aria-label="Filtrar contatos" className={`${inputClass} w-full`} />
      <ul role={multiple ? "group" : "radiogroup"} aria-label="Selecionar contato" className="flex max-h-72 flex-col divide-y divide-line overflow-y-auto rounded-xl border border-line bg-surface">
        {rows === null && <li className="p-3 text-sm text-muted">Carregando contatos…</li>}
        {rows?.length === 0 && <li className="p-3 text-sm text-muted">Nenhum contato encontrado.</li>}
        {rows?.map((c) => {
          const on = value.includes(c.id);
          return (
            <li key={c.id}>
              <label className={`flex cursor-pointer items-center gap-3 px-3 py-2 text-sm ${on ? "bg-accent-soft" : "hover:bg-ground"}`}>
                <input type={multiple ? "checkbox" : "radio"} name="contato" checked={on} onChange={() => toggle(c)} className="shrink-0" />
                <Avatar name={c.name ?? "?"} src={c.photoUrl} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{c.name ?? "Sem nome"}</span>
                  <span className="truncate text-xs text-muted">{[c.phone ? formatBrPhone(c.phone) : null, c.email].filter(Boolean).join(" · ") || "sem telefone nem e-mail"}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
