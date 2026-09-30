"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { saveSlides } from "@/app/c/[slug]/relatorios/actions";
import { CanvaButton } from "@/components/report-toolbar";
import { SLIDE_H, SLIDE_W, SlideThumb, SlideView } from "@/components/slide-view";
import { type Brand, googleFontsHref } from "@/lib/brand-kit";
import { EDITABLE, type Slide, type SlideKind } from "@/lib/report-builder";

const input = "w-full rounded-lg border border-line bg-ground px-2.5 py-1.5 text-sm";
const small = "rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-ground hover:text-ink disabled:opacity-30";
export const KIND_LABEL: Record<SlideKind, string> = { cover: "Capa", text: "Texto", kpis: "Números", charts: "Gráficos", table: "Tabela", next: "Próximos passos", tips: "Sugestões" };

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="flex flex-col gap-1 text-xs text-muted">{label}{children}</label>;
}

// Exportado: também usado no modal de edição rápida dentro da apresentação (slide-deck.tsx).
export function SlideFields({ slide, set }: { slide: Slide; set: (s: Slide) => void }) {
  if (slide.kind === "cover") {
    return (
      <>
        <Field label="Linha de cima (empresa)"><input className={input} value={slide.eyebrow} onChange={(e) => set({ ...slide, eyebrow: e.target.value })} /></Field>
        <Field label="Título"><input className={input} value={slide.title} onChange={(e) => set({ ...slide, title: e.target.value })} /></Field>
        <Field label="Subtítulo"><input className={input} value={slide.subtitle} onChange={(e) => set({ ...slide, subtitle: e.target.value })} /></Field>
        <Field label="Observação"><input className={input} value={slide.note} onChange={(e) => set({ ...slide, note: e.target.value })} /></Field>
      </>
    );
  }
  if (slide.kind === "next") {
    return (
      <>
        <Field label="Título"><input className={input} value={slide.title} onChange={(e) => set({ ...slide, title: e.target.value })} /></Field>
        <Field label="Subtítulo"><input className={input} value={slide.subtitle} onChange={(e) => set({ ...slide, subtitle: e.target.value })} /></Field>
        {slide.items.map((t, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-5 text-right text-xs text-muted">{i + 1}.</span>
            <input className={input} value={t} placeholder="Ação, responsável e prazo" onChange={(e) => set({ ...slide, items: slide.items.map((x, j) => (j === i ? e.target.value : x)) })} />
            <button type="button" className={small} onClick={() => set({ ...slide, items: slide.items.filter((_, j) => j !== i) })} aria-label="Remover ação">✕</button>
          </div>
        ))}
        {slide.items.length < 8 && <button type="button" className={`${small} self-start text-accent`} onClick={() => set({ ...slide, items: [...slide.items, ""] })}>+ Ação</button>}
      </>
    );
  }
  return (
    <p className="rounded-lg bg-ground p-3 text-sm text-muted">
      🔒 Este slide mostra os números do relatório ou as sugestões do Cérebro e não pode ser editado no sistema. Para mudar, baixe o PowerPoint ou use “Abrir no Canva”.
    </p>
  );
}

// Editor da apresentação guardada: capa e próximos passos. Salva no histórico com quem editou.
export function SlideEditor({ slug, id, title, footer, client, initial, brand }: { slug: string; id: string; title: string; footer: string; client: string; initial: Slide[]; brand: Brand }) {
  const router = useRouter();
  const [slides, setSlides] = useState<Slide[]>(initial);
  const [sel, setSel] = useState(Math.max(0, initial.findIndex((s) => EDITABLE.includes(s.kind))));
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState("");
  const [pending, start] = useTransition();
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const base = `/c/${slug}/relatorios/r/${id}`;
  const current = slides[Math.min(sel, slides.length - 1)];
  const meta = { title, client, footer, brand };
  const fontsHref = googleFontsHref([brand.fontHeading, brand.fontBody]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const setCurrent = (s: Slide) => { setSlides(slides.map((x, i) => (i === sel ? s : x))); setDirty(true); setStatus(""); };
  const save = (then?: string) => start(async () => {
    const r = await saveSlides(slug, id, slides);
    setStatus(r.message);
    if (r.ok) { setDirty(false); if (then) router.push(then); }
  });
  const pptx = async () => {
    const { downloadPptx } = await import("@/lib/report-pptx");
    await downloadPptx(meta, slides, `apresentacao-${slug}.pptx`);
  };

  return (
    <div className="flex flex-col gap-4">
      { }
      {fontsHref && <link rel="stylesheet" href={fontsHref} />}
      <div className="flex flex-wrap items-center gap-2">
        <Link href={base} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">← Relatório</Link>
        <h2 className="font-display text-lg font-semibold">Editar slides · {title}</h2>
        <span className="flex-1" />
        <span className={`text-xs ${dirty ? "text-warn" : "text-muted"}`} role="status">{pending ? "Salvando…" : dirty ? "Alterações não salvas" : status}</span>
        <button type="button" onClick={pptx} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">Baixar PowerPoint</button>
        <CanvaButton meta={meta} slides={slides} fileName={`apresentacao-${slug}`} />
        <button type="button" onClick={() => (dirty ? save(`${base}/apresentacao`) : router.push(`${base}/apresentacao`))} className="rounded-lg border border-accent px-3 py-1.5 text-sm font-medium text-accent hover:bg-accent-soft">▶ Apresentar</button>
        <button type="button" onClick={() => save()} disabled={pending || !dirty} className="rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-white hover:bg-accent-ink disabled:opacity-50">Salvar</button>
      </div>
      <p className="rounded-xl border border-line bg-accent-soft/60 px-4 py-2.5 text-xs">
        No sistema dá para editar só a <b>capa (slide 1)</b> e os <b>próximos passos</b>. Os outros slides (os números do relatório e as sugestões do Cérebro, que fecham a apresentação) ficam bloqueados.
        Para mudar qualquer outra coisa (textos, gráficos, cores, fontes, ordem), baixe o PowerPoint ou use “Abrir no Canva” e edite fora do sistema.
      </p>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[210px_1fr]">
        <ol className="flex max-h-[75vh] flex-row gap-2 overflow-auto lg:flex-col" aria-label="Slides">
          {slides.map((s, i) => {
            const editable = EDITABLE.includes(s.kind);
            return (
              <li key={s.id} className={`flex shrink-0 flex-col gap-1 rounded-lg p-1.5 ${i === sel ? "bg-accent-soft ring-2 ring-accent" : "hover:bg-ground"}`}>
                <button type="button" onClick={() => setSel(i)} className={`text-left ${s.hidden ? "opacity-40" : ""}`} aria-label={`Slide ${i + 1}`}>
                  <SlideThumb slide={s} footer={footer} width={180} brand={brand} />
                </button>
                <span className="text-[11px] text-muted">{i + 1}. {KIND_LABEL[s.kind]} {editable ? <b className="text-accent">· editável</b> : "🔒"}</span>
              </li>
            );
          })}
        </ol>

        {current && (
          <div className="grid min-w-0 grid-cols-1 gap-4 2xl:grid-cols-[1.4fr_1fr]">
            <div ref={box} className="min-w-0">
              {width > 0 && (
                <div style={{ width, height: (SLIDE_H * width) / SLIDE_W }} className="relative overflow-hidden rounded-xl border border-line shadow-sm">
                  <div style={{ width: SLIDE_W, height: SLIDE_H, transform: `scale(${width / SLIDE_W})`, transformOrigin: "top left" }}>
                    <SlideView slide={current} footer={footer} brand={brand} />
                  </div>
                </div>
              )}
            </div>
            <div key={current.id} className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-surface p-4">
              <h3 className="text-sm font-semibold">Slide {sel + 1} · {KIND_LABEL[current.kind]}</h3>
              <SlideFields slide={current} set={setCurrent} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
