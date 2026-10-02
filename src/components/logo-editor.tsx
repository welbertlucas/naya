"use client";

import { useRef, useState } from "react";

// Reposicionar o logo antes de salvar: arraste, use o zoom e escolha o enquadramento. Exporta PNG com fundo transparente.
const FRAMES = {
  original: { label: "Proporção original", ratio: 0 },
  horizontal: { label: "Horizontal (3:1)", ratio: 3 },
  quadrado: { label: "Quadrado (1:1)", ratio: 1 },
} as const;
type FrameKey = keyof typeof FRAMES;
const VIEW_W = 360; // largura máxima do quadro na tela
const OUT_W = 1200; // largura do arquivo salvo
const MIN_GOOD_WIDTH = 600;

export type LogoSource = { src: string; width: number; height: number };

export function LogoEditor({ source, dark, onDone, onCancel }: { source: LogoSource; dark: boolean; onDone: (png: Blob) => void; onCancel: () => void }) {
  const [frame, setFrame] = useState<FrameKey>("original");
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [bg, setBg] = useState(dark);
  const [error, setError] = useState("");
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const el = useRef<HTMLImageElement>(null);

  const ratio = FRAMES[frame].ratio || source.width / source.height;
  const fw = ratio >= 1 ? VIEW_W : Math.round(VIEW_W * ratio), fh = Math.round(fw / ratio);
  const fit = Math.min(fw / source.width, fh / source.height); // a imagem inteira cabe no quadro
  const dw = source.width * fit * zoom, dh = source.height * fit * zoom;
  const left = fw / 2 - dw / 2 + pos.x, top = fh / 2 - dh / 2 + pos.y;
  // O centro do logo não sai do quadro (senão a pessoa "perde" a imagem).
  const clamp = (p: { x: number; y: number }) => ({ x: Math.max(-fw / 2, Math.min(fw / 2, p.x)), y: Math.max(-fh / 2, Math.min(fh / 2, p.y)) });

  async function save() {
    if (!el.current) return;
    const outW = frame === "quadrado" ? 800 : OUT_W, outH = Math.round(outW / ratio), r = outW / fw;
    const canvas = document.createElement("canvas");
    canvas.width = outW; canvas.height = outH;
    canvas.getContext("2d")!.drawImage(el.current, left * r, top * r, dw * r, dh * r);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
    if (!blob) return setError("Não foi possível preparar o logo.");
    if (blob.size > 8 * 1024 * 1024) return setError("O arquivo ficou maior que 8 MB. Use uma imagem mais simples ou menor.");
    onDone(blob);
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-ground p-4">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Enquadramento">
        {(Object.keys(FRAMES) as FrameKey[]).map((k) => (
          <button key={k} type="button" onClick={() => { setFrame(k); setPos({ x: 0, y: 0 }); setZoom(1); }}
            className={`rounded-full border px-3 py-1 text-xs ${frame === k ? "border-accent bg-accent-soft font-semibold" : "border-line hover:border-accent"}`}>{FRAMES[k].label}</button>
        ))}
      </div>
      <div
        className="relative mx-auto cursor-grab touch-none overflow-hidden rounded-lg ring-2 ring-accent/40 active:cursor-grabbing"
        style={{ width: fw, height: fh, background: bg ? "#15201B" : "#ffffff" }}
        onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }; }}
        onPointerMove={(e) => { const d = drag.current; if (d) setPos(clamp({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y })); }}
        onPointerUp={() => { drag.current = null; }}
        role="img" aria-label="Ajuste do logo"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={el} src={source.src} alt="" crossOrigin="anonymous" draggable={false} className="pointer-events-none absolute max-w-none select-none" style={{ width: dw, height: dh, left, top }} />
      </div>
      <label className="mx-auto flex w-full max-w-72 items-center gap-2 text-xs text-muted">Zoom
        <input type="range" min={0.3} max={4} step={0.01} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="flex-1 accent-accent" aria-label="Zoom" />
      </label>
      <label className="mx-auto flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={bg} onChange={(e) => setBg(e.target.checked)} className="accent-accent" /> Ver sobre fundo escuro</label>
      <p className="text-center text-xs text-muted">Arraste o logo para reposicionar. A parte vazia fica transparente.</p>
      {source.width < MIN_GOOD_WIDTH && <p className="text-center text-xs text-warn">A imagem é pequena ({source.width} px de largura) e pode ficar borrada nas artes. O ideal é ter pelo menos {MIN_GOOD_WIDTH} px.</p>}
      {error && <p className="text-center text-xs text-bad" role="alert">{error}</p>}
      <div className="flex justify-center gap-2">
        <button type="button" onClick={save} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink">Usar este logo</button>
        <button type="button" onClick={onCancel} className="rounded-lg border border-line bg-surface px-3 py-2 text-sm hover:bg-ground">Cancelar</button>
      </div>
    </div>
  );
}
