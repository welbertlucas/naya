// Gera o arquivo PowerPoint (.pptx) no navegador, com gráficos de verdade (editáveis).
// Abre no PowerPoint, no Google Apresentações e no Canva (Importar arquivo).
import type PptxGenJSType from "pptxgenjs";
import { type Brand, NAYA_BRAND } from "@/lib/brand-kit";
import { type Chart, REPORT_COLORS, type Slide as DeckSlide } from "@/lib/report-builder";

// Cores da marca (kit do cliente ou padrão Naya.ia), definidas a cada arquivo gerado.
let INK = "0A0F1E", COBALT = "2E49C9", ACCENT = "7C95FF", BG = "F7F8FC", SOFT = "EEF1FD";
const MUTED = "5B6478", LINE = "DDE2EE";
// Mistura a cor com branco (ex.: 0,1 = 10% da cor), para fundos suaves.
const tint = (c: string, f: number) => [0, 2, 4].map((i) => Math.round(255 - (255 - parseInt(c.slice(i, i + 2), 16)) * f).toString(16).padStart(2, "0")).join("").toUpperCase();
type Slide = ReturnType<PptxGenJSType["addSlide"]>;
const hex = (c: string) => c.replace("#", "").toUpperCase();

// Imagem (logo) como data URL, para ir dentro do arquivo.
async function dataUrl(url: string | null) {
  if (!url) return null;
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(blob); });
  } catch {
    return null;
  }
}

export async function downloadPptx(meta: { title: string; client: string; footer: string; brand?: Brand }, slides: DeckSlide[], fileName: string) {
  const brand = meta.brand ?? NAYA_BRAND;
  INK = hex(brand.colors.dark); COBALT = hex(brand.colors.primary); ACCENT = hex(brand.colors.accent); BG = hex(brand.colors.light); SOFT = tint(COBALT, 0.1);
  const [logo, logoLight] = brand.custom ? await Promise.all([dataUrl(brand.logoUrl), dataUrl(brand.logoLightUrl ?? brand.logoUrl)]) : [null, null];
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE"; // 13,33 x 7,5 pol.
  pptx.title = meta.title;
  pptx.company = meta.client;
  pptx.author = brand.custom ? brand.name ?? meta.client : "Naya.ia";
  pptx.theme = { headFontFace: brand.fontHeading ?? "Arial", bodyFontFace: brand.fontBody ?? "Arial" };
  const W = 13.33;

  const header = (s: Slide, title: string, sub?: string) => {
    s.background = { color: BG };
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.12, fill: { color: COBALT }, line: { color: COBALT } });
    s.addText(title, { x: 0.6, y: 0.35, w: W - 1.2, h: 0.7, fontFace: brand.fontHeading ?? "Arial", fontSize: 28, bold: true, color: INK });
    if (sub) s.addText(sub, { x: 0.6, y: 0.95, w: W - 1.2, h: 0.4, fontSize: 13, color: MUTED });
    s.addText(meta.footer, { x: 0.6, y: 7.0, w: 8, h: 0.3, fontSize: 9, color: MUTED });
    if (logo) s.addImage({ data: logo, x: W - 2.1, y: 6.93, w: 1.5, h: 0.42, sizing: { type: "contain", w: 1.5, h: 0.42 } });
    else s.addText(brand.custom ? brand.name ?? meta.client : "Naya.ia", { x: W - 3.6, y: 7.0, w: 3, h: 0.3, fontSize: 9, bold: true, color: COBALT, align: "right" });
  };

  const chart = (s: Slide, c: Chart, x: number, y: number, w: number, h: number) => {
    s.addText(c.title, { x, y, w, h: 0.4, fontSize: 14, bold: true, color: INK });
    const box = { x, y: y + 0.45, w, h: h - 0.45 };
    const money = "money" in c && c.money;
    const base = { ...box, showLegend: true, legendPos: "b" as const, legendFontSize: 10, catAxisLabelFontSize: 10, valAxisLabelFontSize: 9, dataLabelFontSize: 9, valAxisLabelFormatCode: money ? '"R$" #,##0' : "#,##0" };
    if (c.type === "column") {
      s.addChart(pptx.ChartType.bar, c.series.map((x) => ({ name: x.label, labels: c.labels, values: x.values })), { ...base, barDir: "col", chartColors: c.series.map((x) => hex(x.color)), showLegend: c.series.length > 1 });
    } else if (c.type === "pie") {
      const items = c.items.filter((i) => i.value > 0);
      s.addChart(pptx.ChartType.doughnut, [{ name: c.title, labels: items.map((i) => i.label), values: items.map((i) => i.value) }], { ...base, holeSize: 55, showPercent: true, legendPos: "r", chartColors: [COBALT, ACCENT, ...REPORT_COLORS.slice(2).map(hex)], dataLabelColor: "FFFFFF" });
    } else {
      const items = [...c.items].reverse(); // o PowerPoint desenha barras de baixo para cima
      s.addChart(pptx.ChartType.bar, [{ name: c.title, labels: items.map((i) => i.label), values: items.map((i) => i.value) }], { ...base, barDir: "bar", showLegend: false, showValue: true, chartColors: [COBALT], dataLabelFormatCode: money ? '"R$" #,##0' : "#,##0" });
    }
  };

  for (const slide of slides.filter((x) => !x.hidden)) {
    const s = pptx.addSlide();
    if (slide.kind === "cover") {
      s.background = { color: INK };
      s.addShape(pptx.ShapeType.ellipse, { x: 8.2, y: -2.2, w: 7.5, h: 7.5, fill: { color: COBALT, transparency: 35 }, line: { color: COBALT, transparency: 100 } });
      s.addShape(pptx.ShapeType.ellipse, { x: 10.4, y: 3.6, w: 4.2, h: 4.2, fill: { color: ACCENT, transparency: 70 }, line: { color: ACCENT, transparency: 100 } });
      s.addText(slide.eyebrow.toUpperCase(), { x: 0.8, y: 2.0, w: 9, h: 0.4, fontSize: 13, color: ACCENT, charSpacing: 3 });
      s.addText(slide.title, { x: 0.8, y: 2.5, w: 9.5, h: 1.6, fontSize: 44, bold: true, color: "FFFFFF", valign: "top", fontFace: brand.fontHeading ?? "Arial" });
      s.addText([slide.subtitle, slide.note].filter(Boolean).join("\n"), { x: 0.8, y: 4.4, w: 9, h: 0.9, fontSize: 16, color: "E6E9F5" });
      if (logoLight) s.addImage({ data: logoLight, x: 0.8, y: 6.35, w: 2.4, h: 0.7, sizing: { type: "contain", w: 2.4, h: 0.7 } });
      else if (brand.custom) s.addText(brand.name ?? meta.client, { x: 0.8, y: 6.6, w: 6, h: 0.4, fontSize: 16, bold: true, color: "FFFFFF" });
      else s.addText([{ text: "naya", options: { color: "FFFFFF", bold: true } }, { text: ".ia", options: { color: "B9A4FF", bold: true } }], { x: 0.8, y: 6.6, w: 3, h: 0.4, fontSize: 16 });
    } else if (slide.kind === "text") {
      header(s, slide.title);
      s.addText(slide.body, { x: 0.6, y: 1.5, w: W - 1.2, h: 5.2, fontSize: 13, color: INK, valign: "top" });
    } else if (slide.kind === "kpis") {
      header(s, slide.title);
      const kpis = slide.kpis.slice(0, 8);
      const charts = slide.charts ?? [];
      const hasCharts = charts.length > 0;
      const per = Math.min(4, kpis.length || 1), cw = (W - 1.2 - (per - 1) * 0.25) / per;
      const rowH = hasCharts ? 1.05 : 1.55, cardH = rowH - 0.15;
      kpis.forEach((k, i) => {
        const x = 0.6 + (i % per) * (cw + 0.25), y = 1.55 + Math.floor(i / per) * rowH;
        s.addShape(pptx.ShapeType.roundRect, { x, y, w: cw, h: cardH, fill: { color: "FFFFFF" }, line: { color: LINE }, rectRadius: 0.1 });
        s.addText(k.label, { x: x + 0.2, y: y + 0.07, w: cw - 0.4, h: hasCharts ? 0.22 : 0.35, fontSize: hasCharts ? 9 : 11, color: MUTED });
        s.addText(k.value, { x: x + 0.2, y: y + (hasCharts ? 0.27 : 0.42), w: cw - 0.4, h: hasCharts ? 0.32 : 0.5, fontSize: hasCharts ? 17 : 24, bold: true, color: INK });
        const good = k.delta !== null && (k.lowerIsBetter ? k.delta < 0 : k.delta > 0);
        const sub = k.delta !== null ? `${k.delta > 0 ? "▲" : k.delta < 0 ? "▼" : "="} ${Math.abs(Math.round(k.delta * 100))}% vs. antes` : k.hint ?? "";
        if (sub) s.addText(sub, { x: x + 0.2, y: y + (hasCharts ? 0.60 : 0.92), w: cw - 0.4, h: hasCharts ? 0.22 : 0.3, fontSize: hasCharts ? 8 : 10, color: k.delta === null || k.delta === 0 ? MUTED : good ? "1D7A45" : "B42323" });
      });
      const insights = slide.insights.filter((t) => t.trim());
      let y = kpis.length ? 1.55 + Math.ceil(kpis.length / per) * rowH + 0.1 : 1.55;
      if (hasCharts) {
        const chartsH = Math.max(1.8, (6.85 - (insights.length ? 0.65 : 0)) - y);
        if (charts.length === 1) chart(s, charts[0], 0.6, y, W - 1.2, chartsH);
        else charts.forEach((c, i) => chart(s, c, 0.6 + i * ((W - 1.2) / 2 + 0.1), y, (W - 1.2) / 2 - 0.1, chartsH));
        y += chartsH + 0.1;
      }
      if (insights.length) {
        const h = Math.max(0.5, 6.9 - y);
        s.addShape(pptx.ShapeType.rect, { x: 0.6, y, w: W - 1.2, h, fill: { color: SOFT }, line: { color: SOFT } });
        s.addText(insights.map((t) => ({ text: t, options: { bullet: { indent: 14 }, breakLine: true } })), { x: 0.8, y: y + 0.08, w: W - 1.6, h: Math.max(0.4, h - 0.16), fontSize: hasCharts ? 11 : 14, color: INK, valign: "top", paraSpaceAfter: 6 });
      }
    } else if (slide.kind === "charts") {
      header(s, slide.title);
      if (slide.charts.length === 1) chart(s, slide.charts[0], 0.6, 1.5, W - 1.2, 5.3);
      else slide.charts.forEach((c, i) => chart(s, c, 0.6 + i * ((W - 1.2) / 2 + 0.1), 1.5, (W - 1.2) / 2 - 0.1, 5.3));
    } else if (slide.kind === "table") {
      header(s, slide.title, slide.subtitle);
      const align = (i: number) => (i ? ("right" as const) : ("left" as const));
      const rows = [slide.head.map((h, i) => ({ text: h, options: { bold: true, color: "FFFFFF", fill: { color: COBALT }, align: align(i) } })), ...slide.rows.map((r) => r.map((c, i) => ({ text: c, options: { align: align(i) } })))];
      s.addTable(rows, { x: 0.6, y: 1.55, w: W - 1.2, fontSize: 12, color: INK, border: { type: "solid", pt: 0.5, color: LINE }, fill: { color: "FFFFFF" }, rowH: 0.42, autoPage: false });
    } else if (slide.kind === "tips") {
      header(s, slide.title, slide.subtitle);
      const cols = slide.groups.length > 4 ? 3 : slide.groups.length > 1 ? 2 : 1, gw = (W - 1.2 - (cols - 1) * 0.3) / cols;
      const rows = Math.ceil(slide.groups.length / cols), gh = (5.3 - (rows - 1) * 0.25) / rows;
      slide.groups.forEach((g, i) => {
        const x = 0.6 + (i % cols) * (gw + 0.3), y = 1.5 + Math.floor(i / cols) * (gh + 0.25);
        s.addShape(pptx.ShapeType.roundRect, { x, y, w: gw, h: gh, fill: { color: "FFFFFF" }, line: { color: LINE }, rectRadius: 0.08 });
        s.addText(`✦  ${g.title}`, { x: x + 0.2, y: y + 0.1, w: gw - 0.4, h: 0.4, fontSize: 15, bold: true, color: COBALT });
        s.addText(g.items.slice(0, slide.groups.length > 4 ? 3 : 4).map((t) => ({ text: t, options: { bullet: { indent: 12 }, breakLine: true } })), { x: x + 0.2, y: y + 0.55, w: gw - 0.4, h: gh - 0.65, fontSize: 11, color: INK, valign: "top", paraSpaceAfter: 4 });
      });
    } else {
      header(s, slide.title, slide.subtitle);
      const items = slide.items.map((t, n) => t.trim() || `Ação ${n + 1}: …  (responsável, prazo)`);
      s.addText(items.map((t) => ({ text: t, options: { bullet: { type: "number" as const, indent: 28 }, breakLine: true } })), { x: 0.8, y: 1.7, w: W - 1.6, h: 4.5, fontSize: 20, color: INK, valign: "top", paraSpaceAfter: 18 });
    }
  }
  await pptx.writeFile({ fileName });
}
