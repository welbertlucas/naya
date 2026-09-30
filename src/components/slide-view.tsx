import { KpiCard, ReportChartView } from "@/components/report-doc";
import { type Brand, brandVars, NAYA_BRAND } from "@/lib/brand-kit";
import type { Slide } from "@/lib/report-builder";

// Um slide desenhado em 1280×720 (quem usa escala para caber na tela ou na página).
export const SLIDE_W = 1280, SLIDE_H = 720;

// Assinatura do rodapé: o logo (ou o nome) do cliente; sem kit, a marca Naya.ia.
function Signature({ brand, dark }: { brand: Brand; dark?: boolean }) {
  const logo = dark ? brand.logoLightUrl ?? brand.logoUrl : brand.logoUrl;
  // eslint-disable-next-line @next/next/no-img-element
  if (brand.custom && logo) return <img src={logo} alt={brand.name ?? "Logo"} className={dark ? "h-10 max-w-56 object-contain" : "h-6 max-w-40 object-contain"} />;
  if (brand.custom && brand.name) return <span className="font-bold" style={{ fontFamily: "var(--b-font-h)", color: dark ? "#fff" : "var(--b-primary)" }}>{brand.name}</span>;
  return <span className="font-display font-bold" style={{ color: dark ? "#fff" : "var(--b-primary)" }}>naya<span style={{ color: "var(--b-accent)" }}>.ia</span></span>;
}

function Frame({ footer, title, sub, brand, children }: { footer: string; title: string; sub?: string; brand: Brand; children: React.ReactNode }) {
  return (
    <div className="relative flex h-full flex-col px-14 pb-6 pt-10 text-ink" style={{ background: "var(--b-light)", fontFamily: "var(--b-font)" }}>
      <div className="absolute inset-x-0 top-0 h-2" style={{ background: "var(--b-primary)" }} />
      <h2 className="text-4xl font-bold" style={{ fontFamily: "var(--b-font-h)" }}>{title}</h2>
      {sub && <p className="mt-1 text-lg text-muted">{sub}</p>}
      <div className="mt-6 min-h-0 flex-1 overflow-hidden">{children}</div>
      <div className="flex items-center justify-between text-xs text-muted">
        <span>{footer}</span>
        <Signature brand={brand} />
      </div>
    </div>
  );
}

export function SlideView({ slide, footer, brand = NAYA_BRAND }: { slide: Slide; footer: string; brand?: Brand }) {
  return <div className="h-full" style={brandVars(brand)}><SlideBody slide={slide} footer={footer} brand={brand} /></div>;
}

function SlideBody({ slide, footer, brand }: { slide: Slide; footer: string; brand: Brand }) {
  if (slide.kind === "cover") {
    return (
      <div className="relative flex h-full flex-col justify-center overflow-hidden px-20 text-white [-webkit-print-color-adjust:exact] [print-color-adjust:exact]" style={{ background: "var(--b-dark)", fontFamily: "var(--b-font)" }}>
        <div className="absolute -right-24 -top-40 size-[560px] rounded-full opacity-70 blur-2xl" style={{ background: "var(--b-primary)" }} />
        <div className="absolute bottom-[-120px] right-40 size-[320px] rounded-full opacity-30 blur-2xl" style={{ background: "var(--b-accent)" }} />
        <div className="relative flex flex-col gap-5">
          <span className="text-base uppercase tracking-[0.3em] opacity-80" style={{ color: "var(--b-accent)" }}>{slide.eyebrow}</span>
          <h1 className="max-w-3xl text-7xl font-bold leading-tight" style={{ fontFamily: "var(--b-font-h)" }}>{slide.title}</h1>
          <p className="text-2xl opacity-90">{slide.subtitle}</p>
          {slide.note && <p className="text-lg opacity-70">{slide.note}</p>}
        </div>
        <span className="absolute bottom-10 left-20 text-2xl"><Signature brand={brand} dark /></span>
      </div>
    );
  }
  if (slide.kind === "text") return <Frame brand={brand} footer={footer} title={slide.title}><p className="whitespace-pre-wrap text-base leading-relaxed">{slide.body}</p></Frame>;
  if (slide.kind === "kpis") {
    const insights = slide.insights.filter((t) => t.trim());
    const charts = slide.charts ?? [];
    return (
      <Frame brand={brand} footer={footer} title={slide.title}>
        <div className="flex h-full flex-col gap-4">
          {slide.kpis.length > 0 && <div className="grid grid-cols-4 gap-4 [&_span.text-2xl]:text-3xl">{slide.kpis.slice(0, 8).map((k, i) => <KpiCard key={i} k={k} />)}</div>}
          {charts.length > 0 && (
            <div className={`grid min-h-0 flex-1 gap-6 ${charts.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
              {charts.map((c, i) => (
                <div key={i} className="flex min-h-0 flex-col gap-3 overflow-hidden rounded-xl border border-line bg-surface p-5 [&_svg.size-40]:size-48">
                  <h3 className="text-lg font-semibold">{c.title}</h3>
                  <div className="min-h-0 flex-1 text-base"><ReportChartView chart={c} /></div>
                </div>
              ))}
            </div>
          )}
          {insights.length > 0 && (
            <ul className="flex flex-col gap-1.5 rounded-xl border-l-8 px-6 py-3 text-lg" style={{ borderColor: "var(--b-primary)", background: "color-mix(in srgb, var(--b-primary) 10%, white)" }}>
              {insights.map((t, i) => <li key={i}>• {t}</li>)}
            </ul>
          )}
        </div>
      </Frame>
    );
  }
  if (slide.kind === "charts") {
    return (
      <Frame brand={brand} footer={footer} title={slide.title}>
        <div className={`grid h-full gap-6 ${slide.charts.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
          {slide.charts.map((c, i) => (
            <div key={i} className="flex flex-col gap-4 overflow-hidden rounded-xl border border-line bg-surface p-6 [&_svg.size-40]:size-56">
              <h3 className="text-xl font-semibold">{c.title}</h3>
              <div className="text-base"><ReportChartView chart={c} /></div>
            </div>
          ))}
        </div>
      </Frame>
    );
  }
  if (slide.kind === "table") {
    return (
      <Frame brand={brand} footer={footer} title={slide.title} sub={slide.subtitle}>
        <table className="w-full overflow-hidden rounded-xl bg-surface text-lg">
          <thead className="text-white" style={{ background: "var(--b-primary)" }}><tr>{slide.head.map((h, i) => <th key={i} className={`px-4 py-2 font-medium ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
          <tbody>{slide.rows.map((r, k) => <tr key={k} className="border-t border-line">{r.map((c, i) => <td key={i} className={`px-4 py-2 ${i ? "text-right tabular-nums" : ""}`}>{c}</td>)}</tr>)}</tbody>
        </table>
      </Frame>
    );
  }
  if (slide.kind === "tips") {
    return (
      <Frame brand={brand} footer={footer} title={slide.title} sub={slide.subtitle}>
        <div className={`grid h-full gap-4 ${slide.groups.length > 4 ? "grid-cols-3" : slide.groups.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
          {slide.groups.map((g, k) => (
            <div key={k} className="flex flex-col gap-2 overflow-hidden rounded-xl border border-line bg-surface p-5">
              <h3 className="flex items-center gap-2 text-xl font-semibold"><span className="grid size-8 place-items-center rounded-full text-sm text-white" style={{ background: "var(--b-primary)" }}>✦</span>{g.title}</h3>
              <ul className="flex flex-col gap-1.5 text-[15px] leading-snug">{g.items.slice(0, slide.groups.length > 4 ? 3 : 4).map((t, i) => <li key={i} className="border-l-2 pl-3" style={{ borderColor: "var(--b-accent)" }}>{t}</li>)}</ul>
            </div>
          ))}
        </div>
      </Frame>
    );
  }
  return (
    <Frame brand={brand} footer={footer} title={slide.title} sub={slide.subtitle}>
      <ol className="flex flex-col gap-6 text-3xl">
        {slide.items.map((t, n) => (
          <li key={n} className="flex items-center gap-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-full text-xl font-bold text-white" style={{ background: "var(--b-primary)" }}>{n + 1}</span>
            <span className={`flex-1 border-b-2 border-dashed border-line pb-2 ${t.trim() ? "" : "text-muted"}`}>{t.trim() || " "}</span>
          </li>
        ))}
      </ol>
    </Frame>
  );
}

// Slide em miniatura (lista do editor, histórico): o mesmo desenho, reduzido.
export function SlideThumb({ slide, footer, width, brand }: { slide: Slide; footer: string; width: number; brand?: Brand }) {
  const scale = width / SLIDE_W;
  return (
    <div style={{ width, height: SLIDE_H * scale }} className="relative overflow-hidden rounded-md border border-line bg-white">
      <div style={{ width: SLIDE_W, height: SLIDE_H, transform: `scale(${scale})`, transformOrigin: "top left" }} className="pointer-events-none">
        <SlideView slide={slide} footer={footer} brand={brand} />
      </div>
    </div>
  );
}

// Todos os slides, um por página, para "Baixar PDF dos slides" (impressão do navegador em 1280×720).
export function PrintSlides({ slides, footer, brand }: { slides: Slide[]; footer: string; brand?: Brand }) {
  return (
    <div className="hidden print:block">
      <style>{"@page { size: 1280px 720px; margin: 0 } @media print { html, body { background: #fff !important } }"}</style>
      {slides.filter((s) => !s.hidden).map((s) => (
        <div key={s.id} style={{ width: SLIDE_W, height: SLIDE_H }} className="overflow-hidden [break-after:page]">
          <SlideView slide={s} footer={footer} brand={brand} />
        </div>
      ))}
    </div>
  );
}
