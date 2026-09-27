import { MemoryBar } from "@/components/memory-bar";

// Cérebro da IA em órbita (como no Motriz): os canais de atendimento giram em volta do cérebro,
// e a barra "memória aprendendo" mostra quanto a IA já conhece a empresa. Só CSS; respeita "reduzir movimento".

const CHANNELS = [
  { label: "WhatsApp", bg: "#1FA855", path: "M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3Zm4.5 12.6c-.2.6-1.1 1.1-1.6 1.1-.4.1-1 .1-1.6-.1-3-1-5-4-5.1-4.2-.2-.2-1.2-1.6-1.2-3s.8-2.2 1-2.5c.3-.3.6-.3.8-.3h.6c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .6l-.4.6c-.2.2-.3.4-.1.7.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.7-.1l.8-1c.2-.3.4-.2.7-.1l1.9.9c.3.1.5.2.5.3.1.2.1.7-.1 1.2Z" },
  { label: "Instagram", bg: "linear-gradient(135deg,#F9A826,#E1306C 50%,#833AB4)", path: "M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5Zm4 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm5-3.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z" },
  { label: "Telegram", bg: "#2AA3DD", path: "M20.7 4.3 3.6 11c-1.2.5-1.2 1.2-.2 1.5l4.4 1.4 1.7 5.2c.2.6.4.8.8.8.4 0 .6-.2.9-.5l2.1-2.1 4.4 3.2c.8.4 1.4.2 1.6-.8l2.9-13.6c.3-1.2-.4-1.7-1.5-1.3ZM9.4 13.6l7.9-5c.4-.2.7-.1.4.2l-6.6 6-.3 3.1-1.4-4.3Z" },
  { label: "Google Chat", bg: "#00AC47", path: "M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-4 3v-3H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 5v4h2v-2h2V9H8Zm6 0v4h2V9h-2Z" },
  { label: "ClickUp", bg: "#7B68EE", path: "M4.5 15.6 7 13.7c1.3 1.7 2.8 2.5 5 2.5 2.1 0 3.6-.8 4.9-2.5l2.6 1.9c-1.9 2.5-4.4 3.8-7.5 3.8s-5.6-1.3-7.5-3.8ZM12 7.4 7.4 11.3 5.3 8.9 12 3.3l6.7 5.6-2.1 2.4L12 7.4Z" },
  { label: "Site", bg: "#6B46E5", path: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm6.9 8h-3a14 14 0 0 0-1.2-5.2A7 7 0 0 1 18.9 11ZM12 5c.8 1 1.7 3.2 1.9 6h-3.8C10.3 8.2 11.2 6 12 5Zm-2.7.8A14 14 0 0 0 8.1 11h-3a7 7 0 0 1 4.2-5.2ZM5.1 13h3a14 14 0 0 0 1.2 5.2A7 7 0 0 1 5.1 13ZM12 19c-.8-1-1.7-3.2-1.9-6h3.8c-.2 2.8-1.1 5-1.9 6Zm2.7-.8a14 14 0 0 0 1.2-5.2h3a7 7 0 0 1-4.2 5.2Z" },
];

export function BrainOrbit({ score, label = "memória aprendendo" }: { score: number; label?: string }) {
  const pct = Math.max(0, Math.min(100, score));
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[340px]" role="img" aria-label={`Cérebro da IA: ${pct}% da memória montada`}>
      <style>{`
        @keyframes ny-orbit { to { transform: rotate(360deg) } }
        @keyframes ny-counter { to { transform: rotate(-360deg) } }
        @keyframes ny-twinkle { 0%,100% { opacity: .15 } 50% { opacity: .9 } }
        @keyframes ny-pulse { 0%,100% { box-shadow: 0 0 0 0 rgba(107,70,229,.35) } 50% { box-shadow: 0 0 0 14px rgba(107,70,229,0) } }
        .ny-orbit { animation: ny-orbit 36s linear infinite }
        .ny-counter { animation: ny-counter 36s linear infinite }
        .ny-twinkle { animation: ny-twinkle 3s ease-in-out infinite }
        .ny-pulse { animation: ny-pulse 2.8s ease-out infinite }
        @media (prefers-reduced-motion: reduce) { .ny-orbit, .ny-counter, .ny-twinkle, .ny-pulse { animation: none } }
      `}</style>
      <div className="absolute inset-[6%] rounded-full border border-[#6B46E5]/10" />
      <div className="absolute inset-[24%] rounded-full border border-dashed border-[#6B46E5]/15" />
      {[[18, 30], [80, 22], [70, 78], [26, 74], [50, 10], [90, 55], [10, 55], [60, 40], [38, 62]].map(([x, y], i) => (
        <span key={i} className="ny-twinkle absolute size-1 rounded-full bg-[#6B46E5]" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${i * 0.37}s` }} aria-hidden />
      ))}
      <div className="ny-orbit absolute inset-[6%]">
        {CHANNELS.map((c, i) => {
          const angle = (i / CHANNELS.length) * 2 * Math.PI;
          return (
            <div key={c.label} className="absolute" style={{ left: `${(50 + 50 * Math.cos(angle)).toFixed(2)}%`, top: `${(50 + 50 * Math.sin(angle)).toFixed(2)}%`, transform: "translate(-50%, -50%)" }}>
              <div className="ny-counter grid size-11 place-items-center rounded-xl shadow-lg" style={{ background: c.bg }} title={c.label}>
                <svg viewBox="0 0 24 24" className="size-6 fill-white" aria-hidden><path d={c.path} /></svg>
              </div>
            </div>
          );
        })}
      </div>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
        <div className="ny-pulse grid size-20 place-items-center rounded-2xl border border-[#6B46E5]/20 bg-white">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="" className="size-12" />
        </div>
        <MemoryBar score={pct} label={label} />
      </div>
    </div>
  );
}
