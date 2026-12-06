"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { WAITING_ALERT_MS, type WaitingConv } from "@/lib/alert-sound";

// F56: enquanto houver cliente esperando a equipe, toca um alerta a cada minuto, marca a aba com "(!)" e mostra uma faixa com o link.
// Para sozinho quando a equipe responde ou devolve a conversa para a Naya. Só funciona com o painel aberto; o navegador libera o som
// depois do primeiro clique ou tecla na página (até lá, fica a faixa e a aba marcada).
function alarm(ctx: AudioContext) {
  const now = ctx.currentTime;
  for (const [i, freq] of [988, 740, 988, 740].entries()) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    const t = now + i * 0.22;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.22);
  }
}

const MARK = "(!) ";
const stripMark = (t: string) => (t.startsWith(MARK) ? t.slice(MARK.length) : t);

export function WaitingAlert({ slug }: { slug: string }) {
  const audio = useRef<AudioContext | null>(null);
  const [waiting, setWaiting] = useState<WaitingConv[]>([]);

  useEffect(() => {
    const unlock = () => {
      audio.current ??= new AudioContext();
      void audio.current.resume();
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);

    let stop = false;
    const tick = async () => {
      if (stop) return;
      try {
        const res = await fetch(`/c/${slug}/esperando`, { cache: "no-store" });
        const data = (await res.json()) as { enabled: boolean; waiting?: WaitingConv[] };
        if (!data.enabled) { stop = true; return; }
        const list = data.waiting ?? [];
        setWaiting(list);
        if (list.length) {
          if (audio.current?.state === "running") alarm(audio.current);
          if (!document.title.startsWith(MARK)) document.title = MARK + document.title;
        } else document.title = stripMark(document.title);
      } catch { /* sem internet agora: tenta de novo no próximo minuto */ }
    };
    const first = setTimeout(() => void tick(), 3000);
    const timer = setInterval(() => void tick(), WAITING_ALERT_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      document.title = stripMark(document.title);
    };
  }, [slug]);

  if (!waiting.length) return null;
  const first = waiting[0];
  const who = waiting.length === 1 ? (first.name ? `${first.name} está` : "Um cliente está") : `${waiting.length} clientes estão`;
  return (
    <div role="alert" className="fixed bottom-4 right-4 z-50 flex max-w-sm items-center gap-3 rounded-xl bg-bad px-4 py-3 text-sm text-white shadow-lg">
      <span>🔔 {who} esperando a equipe.</span>
      <Link href={`/c/${slug}/conversas?c=${first.id}`} className="shrink-0 rounded-full bg-white/20 px-3 py-1 font-medium hover:bg-white/30">Abrir</Link>
    </div>
  );
}
