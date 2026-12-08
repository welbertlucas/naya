"use client";

import { type ReactNode, useEffect, useRef } from "react";

// Linha de filtros que rola de lado em tela estreita (no lugar de quebrar em várias linhas).
// O filtro marcado com aria-current é trazido para a vista, sem rolar a página.
export function FilterRow({ label, active, children }: { label: string; active: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[aria-current]")?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [active]);
  return (
    <div ref={ref} role="group" aria-label={label} className="flex gap-2 overflow-x-auto [scrollbar-width:none] *:shrink-0 *:whitespace-nowrap">
      {children}
    </div>
  );
}
