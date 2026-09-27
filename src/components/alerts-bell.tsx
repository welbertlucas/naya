"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Alert } from "@/lib/alerts";

const TONE = { bad: "bg-bad-soft text-bad", warn: "bg-warn-soft text-warn", info: "bg-accent-soft text-accent-ink" };

// Sininho: total de avisos e a lista ao clicar.
export function AlertsBell({ alerts, dark }: { alerts: Alert[]; dark?: boolean }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);
  const total = alerts.reduce((s, a) => s + a.count, 0);
  const urgent = alerts.some((a) => a.tone === "bad");
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`Avisos: ${total}`}
        className={`relative grid size-9 place-items-center rounded-lg ${dark ? "border border-[#33423b] text-white" : "border border-line bg-surface hover:bg-ground"}`}>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden><path d="M5 8a5 5 0 0 1 10 0c0 5 2 6 2 6H3s2-1 2-6M8.5 17a1.7 1.7 0 0 0 3 0" /></svg>
        {total > 0 && <span className={`absolute -right-1.5 -top-1.5 min-w-5 rounded-full px-1 text-[11px] font-bold text-white ${urgent ? "bg-bad" : "bg-accent"}`}>{total > 99 ? "99+" : total}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-[min(24rem,92vw)] rounded-xl border border-line bg-surface p-3 text-ink shadow-xl">
          <div className="flex items-center justify-between px-1 pb-2">
            <b>Avisos</b>
            <button type="button" onClick={() => router.refresh()} className="text-xs text-accent hover:underline">Atualizar</button>
          </div>
          {alerts.length ? (
            <ul className="flex flex-col gap-1">
              {alerts.map((a) => (
                <li key={a.key}>
                  <Link href={a.href} onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-lg p-2 hover:bg-ground">
                    <span className="text-lg" aria-hidden>{a.icon}</span>
                    <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{a.title}</span><span className="block text-xs text-muted">{a.detail}</span></span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${TONE[a.tone]}`}>{a.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="px-1 py-4 text-center text-sm text-muted">Tudo em dia por aqui ✓</p>}
        </div>
      )}
    </div>
  );
}
