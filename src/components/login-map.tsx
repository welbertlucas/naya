"use client";

import { useEffect, useRef, useState } from "react";

// O mapa da Naya, copiado do site (naya-site/src/components/naya-map.tsx, dados de naya-site/src/content.ts): a marca no centro, seis grupos em volta
// e os itens pequenos ligados por linhas finas. Cada nó flutua devagar no próprio ritmo e as linhas acompanham. No login os títulos são só texto
// (no site levam às seções). Decorativo para quem usa leitor de tela: o formulário é o que importa nesta página. Com "reduzir movimento", nada flutua.
type MapItem = { t: string; x: number; y: number };
type MapGroup = { id: string; title: string; x: number; y: number; items: MapItem[] };
const MAP: MapGroup[] = [
  { id: "atende", title: "Atende", x: 25, y: 20, items: [
    { t: "WhatsApp", x: 8, y: 9 }, { t: "Português, inglês e espanhol", x: 34, y: 6 }, { t: "Entende e responde áudio", x: 7, y: 33 }, { t: "Instagram", x: 38, y: 33 },
  ] },
  { id: "aprende", title: "Aprende o negócio", x: 75, y: 20, items: [
    { t: "Serviços e preços", x: 91, y: 8 }, { t: "Horários", x: 62, y: 7 }, { t: "Modalidades e grade de aulas", x: 90, y: 33 }, { t: "Você aprova o que ela sabe", x: 62, y: 33 },
  ] },
  { id: "equipe", title: "Chama a equipe", x: 12, y: 58, items: [
    { t: "Avisa que é uma IA", x: 8, y: 44 }, { t: "Passa para uma pessoa", x: 25, y: 46 }, { t: "Não promete desconto", x: 9, y: 73 }, { t: "Confirma antes de inventar", x: 32, y: 72 },
  ] },
  { id: "retorno", title: "Volta a falar", x: 88, y: 58, items: [
    { t: "Quem sumiu", x: 92, y: 44 }, { t: "Follow-up", x: 76, y: 46 }, { t: "Qualifica leads", x: 91, y: 73 }, { t: "Pesquisa de satisfação", x: 68, y: 72 },
  ] },
  { id: "resumo", title: "Resume o dia", x: 30, y: 87, items: [
    { t: "E-mail com as conversas", x: 11, y: 94 }, { t: "Novos contatos", x: 30, y: 100 }, { t: "Quem espera resposta", x: 40, y: 93 },
  ] },
  { id: "sistema", title: "Fala com o seu sistema", x: 71, y: 87, items: [
    { t: "Avisos do seu sistema", x: 89, y: 94 }, { t: "Se ele permitir integração", x: 72, y: 100 }, { t: "Registra cada aviso", x: 61, y: 93 },
  ] },
];

type Node = { id: string; x: number; y: number; amp: number };
const NODES: Node[] = [{ id: "c", x: 50, y: 50, amp: 0.35 }, ...MAP.flatMap((g) => [{ id: g.id, x: g.x, y: g.y, amp: 0.9 }, ...g.items.map((it, i) => ({ id: `${g.id}-${i}`, x: it.x, y: it.y, amp: 1.2 }))])];
const BASE = Object.fromEntries(NODES.map((n) => [n.id, n]));
const pos = (id: string) => ({ "--x": `${BASE[id].x}%`, "--y": `${BASE[id].y}%` }) as React.CSSProperties;
const ABS = "absolute left-[var(--x)] top-[var(--y)] -translate-x-1/2 -translate-y-1/2 text-center";

export function LoginMap({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // As linhas se desenham logo depois de abrir (no site, quando o mapa entra na tela).
    const show = requestAnimationFrame(() => setLive(true));
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => cancelAnimationFrame(show);

    // Cada nó tem frequências e fases próprias (sem acaso: o mesmo desenho em toda visita). O ponteiro empurra o mapa de leve para o lado oposto.
    const seed = (s: string, k: number) => { let h = k * 31; for (const c of s) h = (h * 33 + c.charCodeAt(0)) % 10007; return h / 10007; };
    const motion = NODES.map((n) => ({ n, fx: 0.25 + seed(n.id, 1) * 0.35, fy: 0.2 + seed(n.id, 2) * 0.35, px: seed(n.id, 3) * 6.28, py: seed(n.id, 4) * 6.28 }));
    const els = Object.fromEntries(NODES.map((n) => [n.id, el.querySelectorAll<HTMLElement>(`[data-n="${n.id}"]`)]));
    const lines = Array.from(el.querySelectorAll<SVGLineElement>("line[data-a]"));
    let raf = 0, mx = 0, my = 0, cx = 0, cy = 0;
    const onMove = (e: PointerEvent) => { const r = el.getBoundingClientRect(); mx = (e.clientX - r.left) / r.width - 0.5; my = (e.clientY - r.top) / r.height - 0.5; };
    const frame = (now: number) => {
      const t = now / 1000;
      cx += (mx - cx) * 0.04; cy += (my - cy) * 0.04;
      const at: Record<string, [number, number]> = {};
      for (const { n, fx, fy, px, py } of motion) {
        const x = n.x + Math.sin(t * fx + px) * n.amp - cx * n.amp * 1.5;
        const y = n.y + Math.cos(t * fy + py) * n.amp * 1.4 - cy * n.amp * 1.5;
        at[n.id] = [x, y];
        els[n.id].forEach((e) => { e.style.setProperty("--x", `${x}%`); e.style.setProperty("--y", `${y}%`); });
      }
      for (const l of lines) {
        const a = at[l.dataset.a!], b = at[l.dataset.b!];
        l.setAttribute("x1", String(a[0])); l.setAttribute("y1", String(a[1])); l.setAttribute("x2", String(b[0])); l.setAttribute("y2", String(b[1]));
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    window.addEventListener("pointermove", onMove);
    return () => { cancelAnimationFrame(show); cancelAnimationFrame(raf); window.removeEventListener("pointermove", onMove); };
  }, []);

  const line = (a: string, b: string, sub: boolean) => (
    <line key={`${a}-${b}`} data-a={a} data-b={b} pathLength={1} className={`map-line${sub ? " map-line-sub" : ""}`} x1={BASE[a].x} y1={BASE[a].y} x2={BASE[b].x} y2={BASE[b].y} />
  );

  return (
    <div ref={ref} aria-hidden data-live={live || undefined} className={`naya-map relative ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img data-n="c" src="/img/naya-logo-3d.webp" alt="" width={1000} height={347} style={pos("c")} className={`${ABS} z-10 w-[30%] max-w-none`} />
      {MAP.map((g, gi) => (
        <div key={g.id} className="map-group" style={{ "--d": `${gi * 0.18}s` } as React.CSSProperties}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
            {line("c", g.id, false)}
            {g.items.map((_, i) => line(g.id, `${g.id}-${i}`, true))}
          </svg>
          <span data-n={g.id} style={pos(g.id)} className={`map-title ${ABS} w-max z-10 max-w-[30%] font-display text-[clamp(1rem,1.7vw,1.5rem)] font-bold leading-tight tracking-tight text-white`}>
            {g.title}
          </span>
          {g.items.map((it, i) => (
            <span key={it.t} data-n={`${g.id}-${i}`} style={pos(`${g.id}-${i}`)} className={`map-sub ${ABS} w-max max-w-[22%] font-serif text-[clamp(0.72rem,0.95vw,0.9rem)] leading-tight text-white/70`}>
              {it.t}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
