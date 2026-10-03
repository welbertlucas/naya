"use client";

import { useEffect, useState } from "react";

// Barra "memória aprendendo": enche de 0% a 100%, volta para 0% e recomeça, sem parar.
// Com "reduzir movimento" ligado, fica parada mostrando a nota real.
const FILL_MS = 3200;  // tempo para ir de 0% a 100%
const HOLD_MS = 500;   // pausa em 100% antes de recomeçar

export function MemoryBar({ score, dark = false, label = "memória aprendendo" }: { score: number; dark?: boolean; label?: string }) {
  const [value, setValue] = useState(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const id = requestAnimationFrame(() => setValue(Math.max(0, Math.min(100, Math.round(score)))));
      return () => cancelAnimationFrame(id);
    }
    let start = 0;
    let id = 0;
    const tick = (now: number) => {
      if (!start) start = now;
      const t = (now - start) % (FILL_MS + HOLD_MS);
      const p = Math.min(t / FILL_MS, 1);
      setValue(Math.round(100 * (1 - Math.pow(1 - p, 2))));
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [score]);

  return (
    <div className={`flex w-52 flex-col gap-1.5 rounded-lg border px-3 py-2 ${dark ? "border-white/10 bg-white/5" : "border-line bg-surface"}`}>
      <style>{`
        @keyframes mz-shine { from { transform: translateX(-100%) } to { transform: translateX(250%) } }
        .mz-shine { animation: mz-shine 2.2s ease-in-out infinite }
        @media (prefers-reduced-motion: reduce) { .mz-shine { animation: none; opacity: 0 } }
      `}</style>
      <span className={`flex items-center justify-between gap-3 whitespace-nowrap font-mono text-[10px] uppercase tracking-wider ${dark ? "text-white/60" : "text-muted"}`}>
        <span>{label}</span>
        <b className={`tabular-nums ${dark ? "text-white" : "text-ink"}`}>{value}%</b>
      </span>
      <span className={`relative h-1.5 overflow-hidden rounded-full ${dark ? "bg-white/10" : "bg-ground"}`}>
        <span className="relative block h-1.5 overflow-hidden rounded-full bg-gradient-to-r from-[#9db0f2] to-[#3b5bdb]" style={{ width: `${value}%` }}>
          <span className="mz-shine absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/70 to-transparent" aria-hidden />
        </span>
      </span>
    </div>
  );
}
