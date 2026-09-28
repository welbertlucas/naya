"use client";

import { useEffect, useRef } from "react";

// Som de alerta de mensagem nova: pergunta a cada 15 segundos e toca um "plim" gerado pelo próprio navegador.
// O título da aba mostra quantas chegaram até a pessoa voltar para a aba.
function chime(ctx: AudioContext) {
  const now = ctx.currentTime;
  for (const [i, freq] of [880, 1320].entries()) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + i * 0.15);
    gain.gain.exponentialRampToValueAtTime(0.25, now + i * 0.15 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.15 + 0.35);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + i * 0.15);
    osc.stop(now + i * 0.15 + 0.4);
  }
}

export function NewMessageSound({ slug }: { slug: string }) {
  const since = useRef(new Date().toISOString());
  const audio = useRef<AudioContext | null>(null);
  const unseen = useRef(0);
  const baseTitle = useRef("");

  useEffect(() => {
    baseTitle.current = document.title.replace(/^\(\d+\)\s*/, "");
    // O navegador só libera som depois de um clique ou tecla na página.
    const unlock = () => {
      audio.current ??= new AudioContext();
      void audio.current.resume();
    };
    const seen = () => {
      if (document.visibilityState === "visible") { unseen.current = 0; document.title = baseTitle.current; }
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    document.addEventListener("visibilitychange", seen);

    let stop = false;
    const tick = async () => {
      try {
        const res = await fetch(`/c/${slug}/novas-mensagens?desde=${encodeURIComponent(since.current)}`, { cache: "no-store" });
        const data = (await res.json()) as { enabled: boolean; count?: number; latest?: string | null };
        if (!data.enabled) { stop = true; return; }
        if (data.count && data.latest) {
          since.current = data.latest;
          if (audio.current?.state === "running") chime(audio.current);
          if (document.visibilityState !== "visible") {
            unseen.current += data.count;
            document.title = `(${unseen.current}) ${baseTitle.current}`;
          }
        }
      } catch { /* sem internet agora: tenta de novo na próxima */ }
    };
    const timer = setInterval(() => { if (!stop) void tick(); }, 15000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [slug]);

  return null;
}
