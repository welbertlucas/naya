"use client";

import { useEffect, useRef, useState } from "react";
import { DownloadIcon } from "@/components/ui";
import { REPORT_SHEETS } from "@/lib/export-columns";
import { PERIODS } from "@/lib/reports";

// "Baixar planilha" dos relatórios: mesmo jeito do botão de Contatos/Agenda/Satisfação (abre um menu com os
// filtros e uma prévia das colunas antes de baixar), só que aqui dá para escolher também qual dado exportar.
export function ReportExportButton({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState<(typeof REPORT_SHEETS)[number]["key"]>("mensal");
  const [periodo, setPeriodo] = useState("mes");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const current = REPORT_SHEETS.find((s) => s.key === sheet)!;
  const href = `/c/${slug}/relatorios/exportar?r=${sheet}&periodo=${periodo}`;

  return (
    <div ref={box} className="relative inline-block">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface px-4 py-2 text-sm hover:border-accent hover:text-accent">
        <DownloadIcon /> Baixar planilha
      </button>
      {open && (
        <div className="absolute left-0 top-full z-50 mt-2 w-80 rounded-xl border border-line bg-surface p-3 text-sm shadow-xl">
          <label className="flex flex-col gap-1 text-xs text-muted">Dados
            <select value={sheet} onChange={(e) => setSheet(e.target.value as typeof sheet)} className="rounded-lg border border-line bg-ground px-2.5 py-1.5 text-sm text-ink">
              {REPORT_SHEETS.map((s) => <option key={s.key} value={s.key}>{s.title}</option>)}
            </select>
          </label>
          <label className="mt-2 flex flex-col gap-1 text-xs text-muted">Período
            <select value={periodo} onChange={(e) => setPeriodo(e.target.value)} className="rounded-lg border border-line bg-ground px-2.5 py-1.5 text-sm text-ink">
              {PERIODS.filter((x) => x.key !== "outro").map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </select>
          </label>
          <p className="mb-2 mt-3 text-xs text-muted">Esta planilha traz uma coluna para cada um destes dados:</p>
          <ul className="mb-3 flex flex-wrap gap-1.5">
            {current.columns.map((c) => <li key={c} className="rounded-full bg-ground px-2 py-0.5 text-xs">{c}</li>)}
          </ul>
          <a href={href} download onClick={() => setOpen(false)} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-ink">
            <DownloadIcon /> Baixar planilha
          </a>
        </div>
      )}
    </div>
  );
}
