import { BarList, ColumnChart, FunnelChart, PieChart } from "@/components/charts";
import { type Brand, brandVars, googleFontsHref, NAYA_BRAND } from "@/lib/brand-kit";
import { type Block, type Chart, type Kpi, type ReportDoc, formatDelta, formatMoney, formatNumber } from "@/lib/report-builder";

// Desenho do relatório gerado (página para ler e imprimir em PDF). A apresentação usa as mesmas peças.

export function ReportChartView({ chart }: { chart: Chart }) {
  const format = "money" in chart && chart.money ? formatMoney : formatNumber;
  if (chart.type === "column") return <ColumnChart labels={chart.labels} series={chart.series} format={format} unit={chart.labels.length > 13 ? "dia" : "mês"} />;
  if (chart.type === "pie") return <PieChart items={chart.items} format={format} />;
  if (chart.type === "funnel") return <FunnelChart items={chart.items} />;
  return <BarList items={chart.items} format={format} />;
}

export function KpiCard({ k }: { k: Kpi }) {
  const good = k.delta !== null && (k.lowerIsBetter ? k.delta < 0 : k.delta > 0);
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-line bg-surface p-4 break-inside-avoid">
      <span className="text-xs text-muted">{k.label}</span>
      <span className="font-display text-2xl font-bold tabular-nums">{k.value}</span>
      {k.delta !== null ? (
        <span className={`text-xs ${k.delta === 0 ? "text-muted" : good ? "text-ok" : "text-bad"}`}>{formatDelta(k.delta)} vs. antes</span>
      ) : k.hint ? <span className="text-xs text-muted">{k.hint}</span> : null}
    </div>
  );
}

function BlockView({ b, n }: { b: Block; n: number }) {
  return (
    <section className="flex flex-col gap-4 border-t border-line pt-6 print:break-before-page">
      <div className="flex items-baseline gap-3">
        <span className="font-mono text-sm" style={{ color: "var(--b-primary)" }}>{String(n).padStart(2, "0")}</span>
        <h2 className="text-2xl font-bold" style={{ fontFamily: "var(--b-font-h)" }}>{b.title}</h2>
      </div>
      {b.kpis.length > 0 && (
        <div className={`grid grid-cols-2 gap-3 ${["", "lg:grid-cols-1", "lg:grid-cols-2", "lg:grid-cols-3"][b.kpis.length] ?? "lg:grid-cols-4"}`}>
          {b.kpis.map((k) => <KpiCard key={k.label} k={k} />)}
        </div>
      )}
      {b.insights.length > 0 && (
        <ul className="flex flex-col gap-1.5 rounded-xl border-l-4 border-accent bg-accent-soft/60 px-4 py-3 text-sm">
          {b.insights.map((t) => <li key={t}>• {t}</li>)}
        </ul>
      )}
      {b.groups && b.groups.length > 0 && (
        <div className="flex flex-col gap-3">
          {b.source && <p className="text-xs text-muted">{b.source}.</p>}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {b.groups.map((g) => (
              <div key={g.title} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4 break-inside-avoid">
                <h3 className="flex items-center gap-2 text-sm font-semibold"><span className="grid size-6 place-items-center rounded-full bg-accent-soft text-xs text-accent-ink">✦</span>{g.title}</h3>
                <ul className="flex flex-col gap-1.5 text-sm">{g.items.map((t, i) => <li key={i} className="border-l-2 border-accent/40 pl-3">{t}</li>)}</ul>
              </div>
            ))}
          </div>
        </div>
      )}
      {b.charts.length > 0 && (
        <div className={`grid grid-cols-1 gap-4 ${b.charts.length > 1 ? "lg:grid-cols-2" : ""}`}>
          {b.charts.map((c) => (
            <div key={c.title} className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 break-inside-avoid">
              <h3 className="text-sm font-semibold">{c.title}</h3>
              <ReportChartView chart={c} />
            </div>
          ))}
        </div>
      )}
      {b.table && b.table.rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface p-4 break-inside-avoid">
          <h3 className="mb-2 text-sm font-semibold">{b.table.title}</h3>
          <table className="w-full text-sm">
            <thead className="text-xs text-muted"><tr>{b.table.head.map((h, i) => <th key={h} className={`py-1.5 pr-3 font-medium ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
            <tbody>
              {b.table.rows.map((r, k) => <tr key={k} className="border-t border-line">{r.map((c, i) => <td key={i} className={`py-1.5 pr-3 ${i ? "text-right tabular-nums whitespace-nowrap" : ""}`}>{c}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function ReportDocument({ doc, brand = NAYA_BRAND }: { doc: ReportDoc; brand?: Brand }) {
  const fonts = googleFontsHref([brand.fontHeading, brand.fontBody]);
  const logo = brand.logoLightUrl ?? brand.logoUrl;
  return (
    <article className="flex flex-col gap-8 rounded-2xl border border-line bg-ground p-5 sm:p-8 print:border-0 print:p-0" style={{ ...brandVars(brand), fontFamily: "var(--b-font)" }}>
      { }
      {fonts && <link rel="stylesheet" href={fonts} />}
      <header className="relative flex flex-col gap-3 overflow-hidden rounded-2xl p-8 text-white print:[-webkit-print-color-adjust:exact] print:[print-color-adjust:exact]" style={{ background: "radial-gradient(90% 120% at 85% 0%, var(--b-primary) 0%, var(--b-secondary) 55%, var(--b-dark) 100%)" }}>
        <span className="text-xs uppercase tracking-widest opacity-80">{doc.client}{doc.unit ? ` · ${doc.unit}` : ""}</span>
        <h1 className="text-4xl font-bold" style={{ fontFamily: "var(--b-font-h)" }}>{doc.title}</h1>
        <p className="opacity-90">{doc.period} · comparado com {doc.compare}</p>
        <p className="text-xs opacity-70">Gerado em {doc.generatedAt}{brand.custom ? "" : " · Naya.ia"}</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {brand.custom && logo && <img src={logo} alt={brand.name ?? "Logo"} className="absolute right-8 top-8 h-12 max-w-48 object-contain" />}
      </header>
      {doc.notes && (
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="mb-2 font-display text-lg font-semibold">Observações</h2>
          <p className="whitespace-pre-wrap text-sm">{doc.notes}</p>
        </section>
      )}
      {doc.blocks.map((b, i) => <BlockView key={b.key} b={b} n={i + 1} />)}
      {doc.blocks.length === 0 && <p className="text-sm text-muted">Nenhuma seção escolhida.</p>}
    </article>
  );
}
