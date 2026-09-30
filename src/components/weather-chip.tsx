"use client";

import { useEffect, useRef, useState } from "react";
import { dayName, describe, type Weather } from "@/lib/weather-shared";

// Tempo agora na barra de cima; ao clicar, os 7 dias e as dicas da semana.
export function WeatherChip({ w, today, dark }: { w: Weather; today: string; dark?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);
  const now = describe(w.code);
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={`${now.label} em ${w.city}`}
        className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm ${dark ? "border border-[#2c313b] text-white" : "border border-line bg-surface hover:bg-ground"}`}>
        <span aria-hidden>{now.icon}</span><b className="tabular-nums">{w.temp}°</b><span className={`hidden xl:inline ${dark ? "text-white/70" : "text-muted"}`}>{w.city}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-[min(22rem,90vw)] rounded-xl border border-line bg-surface p-4 text-ink shadow-xl">
          <div className="flex items-baseline justify-between">
            <b>{w.city}</b><span className="text-xs text-muted">{now.icon} {now.label} · {w.temp}°C agora</span>
          </div>
          <ul className="mt-3 flex flex-col divide-y divide-line text-sm">
            {w.days.map((d) => (
              <li key={d.date} className="flex items-center justify-between gap-2 py-1.5">
                <span className="w-16">{dayName(d.date, today)}</span>
                <span title={describe(d.code).label}>{describe(d.code).icon}</span>
                <span className="w-16 text-xs text-muted">{d.rain ? `💧 ${d.rain}%` : ""}</span>
                <span className="tabular-nums"><b>{d.max}°</b> <span className="text-muted">{d.min}°</span></span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-col gap-1.5 rounded-lg bg-accent-soft/60 p-3 text-xs">
            <b>Dicas da semana</b>
            {w.tips.map((t) => <span key={t}>• {t}</span>)}
          </div>
        </div>
      )}
    </div>
  );
}
