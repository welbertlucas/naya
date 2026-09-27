"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { CanvaButton } from "@/components/report-toolbar";
import { PrintSlides, SLIDE_H, SLIDE_W, SlideView } from "@/components/slide-view";
import { type Brand, googleFontsHref } from "@/lib/brand-kit";
import type { Slide } from "@/lib/report-builder";

// Escala do slide (desenhado em 1280×720) para caber na tela, sem cortar.
function subscribe(cb: () => void) {
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
}
const getScale = () => Math.min(window.innerWidth / SLIDE_W, (window.innerHeight - 56) / SLIDE_H);

export type DeckMeta = { title: string; client: string; footer: string; brand?: Brand };

// Apresentação em tela cheia: setas ou espaço para passar, F para tela cheia, Esc para sair.
export function SlideDeck({ meta, slides: all, exitHref, editHref, fileName }: { meta: DeckMeta; slides: Slide[]; exitHref: string; editHref?: string; fileName: string }) {
  const router = useRouter();
  const slides = all.filter((s) => !s.hidden);
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);
  const scale = useSyncExternalStore(subscribe, getScale, () => 0);
  const go = useCallback((d: number) => setI((x) => Math.max(0, Math.min(slides.length - 1, x + d))), [slides.length]);
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (["ArrowRight", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); go(1); }
      if (["ArrowLeft", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); go(-1); }
      if (e.key === "Home") setI(0);
      if (e.key === "End") setI(slides.length - 1);
      if (e.key.toLowerCase() === "f") full();
      if (e.key === "Escape" && !document.fullscreenElement) router.push(exitHref);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, exitHref, router, slides.length]);

  const pptx = async () => {
    setBusy(true);
    try {
      const { downloadPptx } = await import("@/lib/report-pptx");
      await downloadPptx(meta, all, `${fileName}.pptx`);
    } finally {
      setBusy(false);
    }
  };
  const current = slides[Math.min(i, slides.length - 1)];

  return (
    <>
      { }
      {meta.brand && googleFontsHref([meta.brand.fontHeading, meta.brand.fontBody]) && <link rel="stylesheet" href={googleFontsHref([meta.brand.fontHeading, meta.brand.fontBody])!} />}
      <PrintSlides slides={all} footer={meta.footer} brand={meta.brand} />
      <div className="fixed inset-0 z-[60] flex flex-col bg-[#05070f] print:hidden">
        <div className="grid min-h-0 flex-1 place-items-center overflow-hidden" onClick={(e) => go(e.clientX > window.innerWidth / 3 ? 1 : -1)}>
          {scale > 0 && current && (
            <div style={{ width: SLIDE_W * scale, height: SLIDE_H * scale }} className="relative overflow-hidden rounded-lg shadow-2xl">
              <div style={{ width: SLIDE_W, height: SLIDE_H, transform: `scale(${scale})`, transformOrigin: "top left" }} className="relative">
                <SlideView slide={current} footer={meta.footer} brand={meta.brand} />
              </div>
            </div>
          )}
        </div>
        <div className="flex h-14 shrink-0 items-center gap-2 overflow-x-auto px-4 text-sm text-white/80">
          <Link href={exitHref} className="shrink-0 rounded-lg px-3 py-1.5 hover:bg-white/10">✕ Sair</Link>
          {editHref && <Link href={editHref} className="shrink-0 rounded-lg px-3 py-1.5 hover:bg-white/10">✎ Editar capa e próximos passos</Link>}
          <span className="flex-1" />
          <button type="button" onClick={() => go(-1)} disabled={i === 0} className="rounded-lg px-3 py-1.5 hover:bg-white/10 disabled:opacity-30" aria-label="Slide anterior">←</button>
          <span className="shrink-0 tabular-nums">{i + 1} / {slides.length}</span>
          <button type="button" onClick={() => go(1)} disabled={i >= slides.length - 1} className="rounded-lg px-3 py-1.5 hover:bg-white/10 disabled:opacity-30" aria-label="Próximo slide">→</button>
          <span className="flex-1" />
          <button type="button" onClick={full} className="shrink-0 rounded-lg px-3 py-1.5 hover:bg-white/10">Tela cheia</button>
          <button type="button" onClick={() => window.print()} className="shrink-0 rounded-lg px-3 py-1.5 hover:bg-white/10">PDF dos slides</button>
          <button type="button" onClick={pptx} disabled={busy} className="shrink-0 rounded-lg bg-accent px-3 py-1.5 font-medium text-white hover:bg-accent-ink disabled:opacity-50">{busy ? "Gerando…" : "Baixar PowerPoint"}</button>
          <CanvaButton meta={meta} slides={all} fileName={fileName} className="shrink-0 rounded-lg px-3 py-1.5 hover:bg-white/10" />
        </div>
      </div>
    </>
  );
}
