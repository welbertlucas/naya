"use client";

import { useEffect, useId, useRef, useState } from "react";
import { dayName, describe, type Weather, type WeatherKind } from "@/lib/weather-shared";

// Ícone do tempo colorido e com leve movimento (como o widget de tempo do iPhone), em vez do emoji.
export function WeatherIcon({ kind, size = 20 }: { kind: WeatherKind; size?: number }) {
  const id = useId();
  const sunGrad = `${id}-sun`, cloudGrad = `${id}-cloud`, darkGrad = `${id}-dark`;
  const sun = (cx = 9, cy = 9, r = 4.2) => (
    <g className="origin-center animate-[weather-spin_16s_linear_infinite]" style={{ transformOrigin: `${cx}px ${cy}px` }}>
      <circle cx={cx} cy={cy} r={r} fill={`url(#${sunGrad})`} />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
        <line key={a} x1={cx} y1={cy - r - 3} x2={cx} y2={cy - r - 1} stroke={`url(#${sunGrad})`} strokeWidth="1.6" strokeLinecap="round" transform={`rotate(${a} ${cx} ${cy})`} />
      ))}
    </g>
  );
  const cloud = (grad: string, x = 0, drift = true) => (
    <path className={drift ? "animate-[weather-drift_6s_ease-in-out_infinite]" : ""} style={{ transform: `translateX(${x}px)` }}
      d="M7.5 17a3.7 3.7 0 0 1 .3-7.4A5 5 0 0 1 17.5 10a3.6 3.6 0 0 1-.5 7H7.5Z" fill={`url(#${grad})`} />
  );
  const rain = (n = 3) => Array.from({ length: n }).map((_, i) => (
    <line key={i} x1={7 + i * 3.5} y1="18" x2={6 + i * 3.5} y2="21.5" stroke="#4a9de8" strokeWidth="1.6" strokeLinecap="round"
      className="animate-[weather-fall_1s_ease-in_infinite]" style={{ animationDelay: `${i * 0.2}s` }} />
  ));
  const snow = (n = 3) => Array.from({ length: n }).map((_, i) => (
    <circle key={i} cx={7 + i * 3.5} cy="19.5" r="1" fill="#bfe3ff" className="animate-[weather-fall_1.8s_ease-in-out_infinite]" style={{ animationDelay: `${i * 0.3}s` }} />
  ));
  const bolt = <path d="M13 17.5 10.5 22l3.5-1.5-1 3.5" stroke="#ffcf4d" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" className="animate-pulse" />;

  return (
    <svg width={size} height={size} viewBox="0 0 24 26" aria-hidden>
      <defs>
        <radialGradient id={sunGrad}><stop offset="0%" stopColor="#ffe27a" /><stop offset="100%" stopColor="#ff9d3d" /></radialGradient>
        <linearGradient id={cloudGrad} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#ffffff" /><stop offset="100%" stopColor="#d7deea" /></linearGradient>
        <linearGradient id={darkGrad} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#aeb9c9" /><stop offset="100%" stopColor="#7c879a" /></linearGradient>
      </defs>
      {kind === "sol" && sun(12, 11, 5.2)}
      {kind === "poucas-nuvens" && <>{sun(8, 8, 3.6)}{cloud(cloudGrad, 2)}</>}
      {kind === "nublado" && cloud(cloudGrad, 2)}
      {kind === "neblina" && (
        <g stroke="#b7c0cc" strokeWidth="1.6" strokeLinecap="round" className="animate-pulse">
          <line x1="3" y1="10" x2="21" y2="10" /><line x1="5" y1="14" x2="19" y2="14" /><line x1="3" y1="18" x2="21" y2="18" />
        </g>
      )}
      {kind === "garoa" && <>{cloud(cloudGrad, 2, false)}{rain(2)}</>}
      {kind === "chuva" && <>{cloud(darkGrad, 2, false)}{rain(3)}</>}
      {kind === "neve" && <>{cloud(cloudGrad, 2, false)}{snow(3)}</>}
      {kind === "tempestade" && <>{cloud(darkGrad, 2, false)}{bolt}</>}
    </svg>
  );
}

// Tempo agora na barra de cima; ao clicar, os 7 dias e as dicas da semana.
export function WeatherChip({ w, today }: { w: Weather; today: string }) {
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
        className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm hover:bg-ground">
        <WeatherIcon kind={now.kind} /><b className="tabular-nums">{w.temp}°</b><span className="hidden text-muted xl:inline">{w.city}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-[min(22rem,90vw)] rounded-xl border border-line bg-surface p-4 text-ink shadow-xl">
          <div className="flex items-baseline justify-between">
            <b>{w.city}</b><span className="flex items-center gap-1 text-xs text-muted"><WeatherIcon kind={now.kind} size={16} /> {now.label} · {w.temp}°C agora</span>
          </div>
          <ul className="mt-3 flex flex-col divide-y divide-line text-sm">
            {w.days.map((d) => (
              <li key={d.date} className="flex items-center justify-between gap-2 py-1.5">
                <span className="w-16">{dayName(d.date, today)}</span>
                <span title={describe(d.code).label}><WeatherIcon kind={describe(d.code).kind} size={18} /></span>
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
