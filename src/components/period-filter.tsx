"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarIcon, CheckIcon, ChevronDownIcon, buttonClass, inputClass } from "@/components/ui";

// Botão "Período" da Visão geral do NPS: o texto do botão é sempre "Período"; a opção escolhida só aparece
// marcada dentro do menu. "Customizado" abre, dentro do próprio menu, o seletor de data inicial e final.
// O filtro vive na URL (?periodo=…&de=…&ate=…) — quem calcula os números é o servidor (nps_report).
export function PeriodFilter({ base, options, current, de, ate }: {
  base: string; options: readonly { key: string; label: string }[]; current: string; de?: string; ate?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [from, setFrom] = useState(de ?? "");
  const [to, setTo] = useState(ate ?? "");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc); };
  }, [open]);

  const go = (qs: string) => { setOpen(false); router.push(`${base}?${qs}`, { scroll: false }); };

  return (
    <div ref={box} className="relative inline-block">
      <button type="button" onClick={() => { setOpen((o) => !o); setCustom(false); }} aria-expanded={open} aria-haspopup="menu"
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">
        <CalendarIcon /> Período <ChevronDownIcon />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-60 rounded-xl border border-line bg-surface p-1.5 text-sm shadow-xl">
          {options.map((o) => {
            const selected = o.key === current;
            return (
              <button key={o.key} type="button" role="menuitemradio" aria-checked={selected}
                onClick={() => (o.key === "custom" ? setCustom(true) : go(`periodo=${o.key}`))}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-ground ${selected ? "font-semibold text-ink" : "text-muted hover:text-ink"}`}>
                {o.label}
                {selected && <CheckIcon />}
              </button>
            );
          })}
          {custom && (
            <form className="mt-1 flex flex-col gap-2 border-t border-line px-2.5 pb-1 pt-2.5"
              onSubmit={(e) => { e.preventDefault(); if (from && to) go(`periodo=custom&de=${from}&ate=${to}`); }}>
              <label className="flex flex-col gap-1 text-xs text-muted">Data inicial
                <input type="date" required value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted">Data final
                <input type="date" required value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={inputClass} />
              </label>
              <button type="submit" className={buttonClass}>Aplicar</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
