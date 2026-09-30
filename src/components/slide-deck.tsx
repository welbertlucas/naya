"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { saveSlides } from "@/app/c/[slug]/relatorios/actions";
import { CanvaButton } from "@/components/report-toolbar";
import { KIND_LABEL, SlideFields } from "@/components/slide-editor";
import { PrintSlides, SLIDE_H, SLIDE_W, SlideView } from "@/components/slide-view";
import { type Brand, googleFontsHref } from "@/lib/brand-kit";
import { EDITABLE, type Slide } from "@/lib/report-builder";

// Escala do slide (desenhado em 1280×720) para caber na tela, sem cortar.
function subscribe(cb: () => void) {
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
}
const getScale = () => Math.min(window.innerWidth / SLIDE_W, (window.innerHeight - 56) / SLIDE_H);

export type DeckMeta = { title: string; client: string; footer: string; brand?: Brand };

// Apresentação em tela cheia: setas ou espaço para passar, F para tela cheia, Esc para sair.
export function SlideDeck({ meta, slides: initialSlides, exitHref, slug, id, fileName }: { meta: DeckMeta; slides: Slide[]; exitHref: string; slug: string; id: string; fileName: string }) {
  const router = useRouter();
  const [all, setAll] = useState<Slide[]>(initialSlides);
  const slides = all.filter((s) => !s.hidden);
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [saving, startSave] = useTransition();
  const [saveMsg, setSaveMsg] = useState("");
  const scale = useSyncExternalStore(subscribe, getScale, () => 0);
  const go = useCallback((d: number) => setI((x) => Math.max(0, Math.min(slides.length - 1, x + d))), [slides.length]);
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Com o modal de edição aberto, só Esc mexe (fecha); o resto é digitação normal nos campos.
      if (editOpen) { if (e.key === "Escape") setEditOpen(false); return; }
      if (["ArrowRight", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); go(1); }
      if (["ArrowLeft", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); go(-1); }
      if (e.key === "Home") setI(0);
      if (e.key === "End") setI(slides.length - 1);
      if (e.key.toLowerCase() === "f") full();
      if (e.key === "Escape" && !document.fullscreenElement) router.push(exitHref);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, exitHref, router, slides.length, editOpen]);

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
  const editableSlides = all.filter((s) => EDITABLE.includes(s.kind));
  const saveInline = () => startSave(async () => {
    const r = await saveSlides(slug, id, all);
    setSaveMsg(r.message);
    if (r.ok) setEditOpen(false);
  });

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
          <button type="button" onClick={() => { setSaveMsg(""); setEditOpen(true); }} className="shrink-0 rounded-lg px-3 py-1.5 hover:bg-white/10">✎ Editar capa e próximos passos</button>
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
      {editOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 print:hidden" onClick={() => setEditOpen(false)}>
          <div onClick={(e) => e.stopPropagation()} className="flex max-h-[90vh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-xl bg-surface p-5 text-ink shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">Editar capa e próximos passos</h3>
              <button type="button" onClick={() => setEditOpen(false)} aria-label="Fechar" className="rounded-md px-2 py-1 text-muted hover:bg-ground hover:text-ink">✕</button>
            </div>
            {editableSlides.map((s) => (
              <div key={s.id} className="flex flex-col gap-2 rounded-lg border border-line p-3">
                <span className="text-xs font-semibold text-muted">{KIND_LABEL[s.kind]}</span>
                <SlideFields slide={s} set={(next) => setAll((cur) => cur.map((x) => (x.id === s.id ? next : x)))} />
              </div>
            ))}
            <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
              <span className="mr-auto text-xs text-muted" role="status">{saving ? "Salvando…" : saveMsg}</span>
              <button type="button" onClick={() => setEditOpen(false)} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">Cancelar</button>
              <button type="button" disabled={saving} onClick={saveInline} className="rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-50">Salvar</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
