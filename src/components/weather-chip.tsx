"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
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

// Gradiente de céu conforme a hora do dia, como o widget do Apple Weather (madrugada, amanhecer, dia, entardecer).
function skyGradient(hour: number) {
  if (hour < 5 || hour >= 20) return { css: "linear-gradient(160deg, #0e1030 0%, #232a5c 55%, #3b4180 100%)", night: true };
  if (hour < 7) return { css: "linear-gradient(160deg, #2c2f5c 0%, #7a5a8f 55%, #e08a5a 100%)", night: false };
  if (hour < 17) return { css: "linear-gradient(160deg, #2f80c4 0%, #63b3e8 60%, #9fd4f5 100%)", night: false };
  return { css: "linear-gradient(160deg, #2b3160 0%, #a1547a 55%, #e2793f 100%)", night: false };
}

function Stars({ seed }: { seed: number }) {
  const stars = useMemo(() => Array.from({ length: 6 }, (_, i) => {
    const r = (n: number) => ((seed + i * 37 + n * 91) % 100) / 100;
    return { top: 15 + r(1) * 70, left: 8 + r(2) * 84, size: 1 + r(3) * 0.8, delay: r(4) * 3 };
  }), [seed]);
  return (
    <>
      {stars.map((s, i) => (
        <span key={i} className="absolute rounded-full bg-white animate-[weather-twinkle_3s_ease-in-out_infinite]"
          style={{ top: `${s.top}%`, left: `${s.left}%`, width: s.size, height: s.size, animationDelay: `${s.delay}s` }} />
      ))}
    </>
  );
}

// Tempo agora na barra de cima: o botão inteiro vira o céu (cor conforme a hora do dia), como o widget do iPhone.
// Na mesma altura/proporção da barra "Peça para a Naya" ao lado — tudo numa linha só.
// `compact` é a versão da barra escura do celular e do tablet (ao lado da busca): abaixo de 640px só o ícone do tempo e a temperatura (abaixo de
// 340px só a temperatura, para o texto da busca caber); a partir de 640px entra o nome da cidade; a partir de 768px, o resumo do dia (igual ao do computador). A previsão da semana é a mesma.
// `top` é a versão da primeira linha da barra do celular (ao lado do sino, abaixo de 640px): ícone e temperatura, só a temperatura abaixo de 375px.
export function WeatherChip({ w, today, compact = false, top = false }: { w: Weather; today: string; compact?: boolean; top?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);
  const now = describe(w.code);
  const hour = new Date().getHours();
  const sky = skyGradient(hour);
  const todayRow = w.days.find((d) => d.date === today);
  return (
    <div ref={box} className={`relative shrink-0 ${compact ? "flex" : ""}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={`${now.label} em ${w.city}`}
        aria-label={compact ? `Previsão do tempo em ${w.city}: ${w.temp}°, ${now.label}` : undefined}
        className={`relative flex items-center overflow-hidden rounded-xl py-1.5 text-white shadow-sm ${top ? "gap-1.5 px-2" : "gap-2 px-3"}`} style={{ background: sky.css }}>
        {sky.night && <Stars seed={Math.round(w.temp * 7 + w.code)} />}
        {!sky.night && <span className="absolute -right-2 -top-2 size-8 rounded-full bg-white/25 blur-md" aria-hidden />}
        {top && <span className="relative grid place-items-center max-[374px]:hidden"><WeatherIcon kind={now.kind} size={20} /></span>}
        {compact && !top && <span className="relative grid place-items-center max-[340px]:hidden sm:hidden"><WeatherIcon kind={now.kind} size={20} /></span>}
        <span className="relative flex items-baseline gap-1.5">
          <b className={`text-sm font-bold ${compact || top ? "hidden sm:inline" : ""}`}>{w.city}</b>
          <span className="text-base font-semibold leading-none">{w.temp}°</span>
        </span>
        <span className={`relative hidden text-[11px] text-white/75 ${top ? "" : "md:inline"}`}>
          {now.label}{todayRow ? ` · Máx ${todayRow.max}° Mín ${todayRow.min}°` : ""}
        </span>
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
                <span className="w-14 text-xs text-muted">{d.rain ? `${d.rain}% chuva` : ""}</span>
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
