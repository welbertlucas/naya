"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { setContactTemperature } from "@/app/c/[slug]/actions";

// Cores e "quanto sobe o mercúrio" de cada opção — pensado pra lembrar o widget de temperatura do iPhone.
const OPTIONS: { value: string; label: string; from: string; to: string; fill: number }[] = [
  { value: "quente", label: "Quente", from: "#ffb648", to: "#ff5f6d", fill: 0.92 },
  { value: "morno", label: "Morno", from: "#ffe07a", to: "#ffa53d", fill: 0.55 },
  { value: "frio", label: "Frio", from: "#8fe3ff", to: "#3f8cff", fill: 0.18 },
  { value: "", label: "Automática", from: "#cfd3da", to: "#9aa0ab", fill: 0.35 },
];

function ThermoIcon({ id, from, to, fill, size = 15 }: { id: string; from: string; to: string; fill: number; size?: number }) {
  const top = 3.5, bottom = 11.4;
  const litY = bottom - (bottom - top) * fill;
  return (
    <svg width={size} height={size * 1.25} viewBox="0 0 14 17.5" aria-hidden>
      <defs><linearGradient id={id} x1="0" y1="1" x2="0" y2="0"><stop offset="0%" stopColor={from} /><stop offset="100%" stopColor={to} /></linearGradient></defs>
      <path d="M8.4 11V3.3a1.4 1.4 0 1 0-2.8 0V11a2.8 2.8 0 1 0 2.8 0Z" fill="white" fillOpacity=".35" stroke="white" strokeWidth="1.1" strokeLinejoin="round" />
      <circle cx="7" cy="13.6" r="2.35" fill={`url(#${id})`} />
      <rect x="5.75" y={litY} width="2.5" height={Math.max(0, bottom - litY)} rx="1.25" fill={`url(#${id})`} />
    </svg>
  );
}

// Temperatura do contato, no estilo de um widget colorido (iPhone): em branco/automática, a Naya calcula sozinha
// pelo histórico de conversas e agendamentos; escolher aqui fixa manualmente.
export function TemperatureSelect({ slug, contactId, initial, canEdit }: { slug: string; contactId: string; initial: string | null; canEdit: boolean }) {
  const [value, setValue] = useState(initial ?? "");
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const gradId = useId();
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);
  if (!canEdit) return null;
  const current = OPTIONS.find((o) => o.value === value) ?? OPTIONS[3];
  const choose = (v: string) => {
    setValue(v);
    setOpen(false);
    start(async () => { await setContactTemperature(slug, contactId, v); });
  };

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} disabled={pending} aria-expanded={open} title="Temperatura do contato"
        className="flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-white shadow-sm animate-[temp-glow_2.6s_ease-in-out_infinite] disabled:opacity-60"
        style={{ background: `linear-gradient(135deg, ${current.from}, ${current.to})` }}>
        <ThermoIcon id={`${gradId}-btn`} from="#ffffff" to="#ffffff" fill={current.fill} />
        {current.label}
      </button>
      {open && (
        <div className="absolute left-0 top-full z-50 mt-1.5 flex w-40 flex-col gap-1 rounded-xl border border-line bg-surface p-1.5 shadow-xl">
          {OPTIONS.map((o) => (
            <button key={o.value} type="button" onClick={() => choose(o.value)}
              className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-ground ${o.value === value ? "bg-ground font-semibold" : ""}`}>
              <ThermoIcon id={`${gradId}-${o.value || "auto"}`} from={o.from} to={o.to} fill={o.fill} size={13} />
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
