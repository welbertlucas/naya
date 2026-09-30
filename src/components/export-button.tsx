"use client";

import { useEffect, useRef, useState } from "react";
import { DownloadIcon } from "@/components/ui";
import { EXPORT_COLUMNS, type ExportType } from "@/lib/export-columns";

// Botão "Baixar planilha": mostra quais dados vêm no arquivo antes de baixar (CSV que abre no Excel ou no Google Planilhas).
export function ExportButton({ href, label = "Baixar planilha" }: { href: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const tipo = new URL(href, "https://x.invalid").searchParams.get("tipo") as ExportType | null;
  const columns = tipo ? EXPORT_COLUMNS[tipo] : null;

  return (
    <div ref={box} className="relative inline-block">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:border-accent hover:text-accent">
        <DownloadIcon /> {label}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-line bg-surface p-3 text-sm shadow-xl">
          {columns ? (
            <>
              <p className="mb-2 text-xs text-muted">Esta planilha traz uma coluna para cada um destes dados:</p>
              <ul className="mb-3 flex flex-wrap gap-1.5">
                {columns.map((c) => <li key={c} className="rounded-full bg-ground px-2 py-0.5 text-xs">{c}</li>)}
              </ul>
            </>
          ) : null}
          <a href={href} download onClick={() => setOpen(false)} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-ink">
            <DownloadIcon /> Baixar planilha
          </a>
        </div>
      )}
    </div>
  );
}
