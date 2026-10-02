// Arte em PowerPoint (.pptx) com camadas editáveis (textos, formas, foto e logo separados).
// Roda no navegador (sem custo de servidor) e abre no Canva por "Importar arquivo", no PowerPoint e no Google Apresentações.
// Reproduz os 5 modelos de src/lib/art-render.tsx: mesma estrutura, medidas e cores. Qualquer ajuste de layout
// em um precisa ser feito no outro. A altura dos textos é estimada (o PowerPoint não mede texto antes de abrir).
import type PptxGenJSType from "pptxgenjs";
import { type ArtContent, FORMATS, type FormatKey, type TemplateKey } from "@/lib/arts";
import type { Brand } from "@/lib/brand-kit";

type Slide = ReturnType<PptxGenJSType["addSlide"]>;
type Align = "left" | "center";
// h = altura fixa; fit = altura que depende da largura da coluna (textos que quebram em várias linhas).
type Item = { h: number; fit?: (w: number) => number; draw: (x: number, y: number, w: number, align: Align) => void };

const artFileUrl = (path: string) => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/artes/${path}`;
const hex = (c: string) => c.replace("#", "").toUpperCase();
// Mistura fg sobre bg (a = opacidade de fg), para simular o branco translúcido da arte.
const mix = (fg: string, bg: string, a: number) => [0, 2, 4].map((i) => Math.round(parseInt(fg.slice(i, i + 2), 16) * a + parseInt(bg.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, "0")).join("").toUpperCase();

function loadImage(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new window.Image();
    img.crossOrigin = "anonymous"; // sem isso o canvas fica "contaminado" e não exporta
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
const canvasOf = (w: number, h: number) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
// Recorta a imagem para caber na caixa (como object-fit: cover), opcionalmente em círculo com borda.
function coverImage(img: HTMLImageElement, w: number, h: number, focus: { x: number; y: number }, circle?: { border: number; color: string }) {
  const k = Math.min(1, 1600 / Math.max(w, h));
  const c = canvasOf(w * k, h * k);
  const g = c.getContext("2d")!;
  if (circle) { g.beginPath(); g.arc(c.width / 2, c.height / 2, c.width / 2, 0, Math.PI * 2); g.clip(); }
  const r = Math.max(c.width / img.naturalWidth, c.height / img.naturalHeight);
  // Mesma regra do object-position do CSS: o ponto de foco da foto acompanha o ponto de foco da caixa.
  const dw = img.naturalWidth * r, dh = img.naturalHeight * r;
  g.drawImage(img, (c.width - dw) * (focus.x / 100), (c.height - dh) * (focus.y / 100), dw, dh);
  if (circle) {
    g.lineWidth = circle.border * k * 2; g.strokeStyle = circle.color;
    g.beginPath(); g.arc(c.width / 2, c.height / 2, c.width / 2, 0, Math.PI * 2); g.stroke();
  }
  return c.toDataURL(circle ? "image/png" : "image/jpeg", 0.9);
}
function gradientImage(w: number, h: number, c1: string, c2: string) {
  const c = canvasOf(Math.min(w, 1080) / 2, Math.min(h, 1920) / 2);
  const g = c.getContext("2d")!;
  // 135deg do CSS: do canto superior esquerdo ao inferior direito.
  const gr = g.createLinearGradient(0, 0, c.width, c.height);
  gr.addColorStop(0, c1); gr.addColorStop(1, c2);
  g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.92);
}
// Escurecido da foto de fundo: PNG com transparência, de cima (mais leve) para baixo (mais forte), como no render.
function shadeImage(w: number, h: number, dark: string, shade: number) {
  const c = canvasOf(8, Math.min(h, 960) / 4);
  const g = c.getContext("2d")!;
  const rgb = [1, 3, 5].map((i) => parseInt(dark.slice(i, i + 2), 16)).join(",");
  const gr = g.createLinearGradient(0, 0, 0, c.height);
  gr.addColorStop(0, `rgba(${rgb},${shade * 0.55})`); gr.addColorStop(1, `rgba(${rgb},${Math.min(0.95, shade * 1.3)})`);
  g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}
function pngOf(img: HTMLImageElement) {
  const c = canvasOf(img.naturalWidth, img.naturalHeight);
  c.getContext("2d")!.drawImage(img, 0, 0);
  return c.toDataURL("image/png");
}

export async function downloadArtPptx({ content: c, template, format, brand, fileName }: { content: ArtContent; template: TemplateKey; format: FormatKey; brand: Brand; fileName: string }) {
  const { w: W, h: H } = FORMATS[format];
  const s = format === "paisagem" ? 0.62 : W / 1080;
  const wide = format === "paisagem", tall = format === "stories", square = format === "quadrado";
  const px = (n: number) => Math.round(n * s);
  const inch = (n: number) => n / 96;
  const col = { primary: hex(brand.colors.primary), secondary: hex(brand.colors.secondary), accent: hex(brand.colors.accent), dark: hex(brand.colors.dark), light: hex(brand.colors.light) };
  const head = brand.fontHeading ?? "Inter", bodyF = brand.fontBody ?? "Inter";
  const contacts = c.showContacts ? [brand.instagram ? `@${brand.instagram}` : null, brand.whatsapp, brand.site].filter(Boolean).join("  ·  ") : "";
  const photoUrl = !c.photo ? null : /^https?:\/\//.test(c.photo) ? c.photo : artFileUrl(c.photo);
  const [photo, logoDark, logoLight] = await Promise.all([loadImage(photoUrl), c.showLogo ? loadImage(brand.logoUrl) : null, c.showLogo ? loadImage(brand.logoLightUrl ?? brand.logoUrl) : null]);

  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: "ARTE", width: inch(W), height: inch(H) });
  pptx.layout = "ARTE";
  pptx.title = c.headline || "Arte";
  pptx.author = brand.name ?? "Naya.ia";
  const slide: Slide = pptx.addSlide();

  // ---------- medidas e peças ----------
  const lines = (text: string, size: number, width: number, bold = false) => Math.max(1, Math.ceil((text.length * size * (bold ? 0.57 : 0.5)) / width));
  const rect = (x: number, y: number, w: number, h: number, fill: string, radius = 0) =>
    slide.addShape(radius ? pptx.ShapeType.roundRect : pptx.ShapeType.rect, { x: inch(x), y: inch(y), w: inch(w), h: inch(h), fill: { color: fill }, line: { color: fill, width: 0 }, ...(radius ? { rectRadius: Math.min(inch(radius), inch(Math.min(w, h) / 2)) } : {}) });
  const text = (t: string, x: number, y: number, w: number, h: number, o: { size: number; color: string; font: string; bold?: boolean; align?: Align; lh?: number; strike?: boolean; spacing?: number; oneLine?: boolean }) =>
    slide.addText(t, { x: inch(x), y: inch(y), w: inch(w), h: inch(h), fontFace: o.font, fontSize: o.size * 0.75, bold: o.bold, color: o.color, align: o.align ?? "left", valign: "top", margin: 0, wrap: !o.oneLine, lineSpacingMultiple: o.lh, strike: o.strike ? "sngStrike" : undefined, charSpacing: o.spacing });

  const badge = (bg: string, color: string): Item | null => {
    if (!c.badge) return null;
    const size = px(30), padX = bg === "transparent" ? 0 : px(26), padY = bg === "transparent" ? 0 : px(10);
    const tw = c.badge.length * (size * 0.78 + 3);
    const w = tw + padX * 2, h = size * 1.25 + padY * 2;
    return { h, draw: (x, y, cw, align) => {
      const bx = align === "center" ? x + (cw - w) / 2 : x;
      if (bg !== "transparent") rect(bx, y, w, h, bg, px(40));
      text(c.badge.toUpperCase(), bx + padX, y + padY, tw + 4, size * 1.25, { size, color, font: bodyF, bold: true, align: "left", spacing: 2, oneLine: true });
    } };
  };
  const texts = (color: string, sub: string, big: number): Item[] => {
    const out: Item[] = [];
    const add = (t: string, size: number, lh: number, o: { font: string; bold?: boolean; color: string }) => {
      if (!t) return;
      out.push({
        h: 0, fit: (w) => lines(t, size, w, o.bold) * size * lh,
        draw: (x, y, w, align) => text(t, x, y, w, lines(t, size, w, o.bold) * size * lh, { size, lh, color: o.color, font: o.font, bold: o.bold, align }),
      });
    };
    add(c.headline, px((c.headline.length > 40 ? 70 : 88) * big), 1.08, { font: head, bold: true, color });
    add(c.subheadline, px(40), 1.25, { font: bodyF, color: sub });
    add(c.body, px(32), 1.35, { font: bodyF, color: sub });
    return out;
  };
  const price = (color: string, muted: string): Item | null => {
    if (!c.price) return null;
    const size = px(84), osize = px(36);
    const pw = c.price.length * size * 0.6, ow = c.oldPrice ? c.oldPrice.length * osize * 0.55 : 0;
    return { h: size * 1.1, draw: (x, y, cw, align) => {
      const total = pw + (ow ? ow + px(18) : 0);
      let cx = align === "center" ? x + (cw - total) / 2 : x;
      if (c.oldPrice) { text(c.oldPrice, cx, y + size * 1.1 - osize * 1.3, ow + 4, osize * 1.3, { size: osize, color: muted, font: bodyF, strike: true, oneLine: true }); cx += ow + px(18); }
      text(c.price, cx, y, pw + 8, size * 1.1, { size, color, font: head, bold: true, oneLine: true });
    } };
  };
  const cta = (bg: string, color: string): Item | null => {
    if (!c.cta) return null;
    const size = px(36), padX = px(44), padY = px(22);
    const tw = c.cta.length * size * 0.58, w = tw + padX * 2, h = size * 1.25 + padY * 2;
    return { h, draw: (x, y, cw, align) => {
      const bx = align === "center" ? x + (cw - w) / 2 : x;
      rect(bx, y, w, h, bg, px(60));
      text(c.cta, bx + padX, y + padY, tw + 6, size * 1.25, { size, color, font: bodyF, bold: true, oneLine: true });
    } };
  };
  const footer = (color: string, light: boolean): Item | null => {
    const logo = light ? logoLight ?? logoDark : logoDark;
    if (!contacts && !logo) return null;
    const lh = px(80), lw = logo ? Math.min(px(320), (logo.naturalWidth / logo.naturalHeight) * lh) : 0;
    const size = px(26);
    const h = Math.max(logo ? lh : 0, size * 1.3);
    return { h, draw: (x, y, cw) => {
      const tw = cw - lw - (logo ? px(20) : 0);
      text(contacts || c.footer, x, y + (h - size * 1.3) / 2, tw, size * 1.3 * lines(contacts || c.footer, size, tw), { size, color: mix(color, "FFFFFF", 0.85), font: bodyF });
      if (logo) slide.addImage({ data: pngOf(logo), x: inch(x + cw - lw), y: inch(y + (h - lh) / 2), w: inch(lw), h: inch(lh) });
    } };
  };

  // Empilha as peças numa coluna (altura calculada pela largura) e devolve a altura total.
  const measure = (items: (Item | null)[], gap: number, w: number) => {
    const list = items.filter((i): i is Item => !!i);
    const hs = list.map((i) => (i.fit ? i.fit(w) : i.h));
    return { list, hs, total: hs.reduce((a, b) => a + b, 0) + gap * Math.max(0, list.length - 1) };
  };
  const stack = (items: (Item | null)[], gap: number, x: number, y: number, w: number, align: Align = "left", from: "top" | "bottom" = "top") => {
    const { list, hs, total } = measure(items, gap, w);
    let cy = from === "top" ? y : y - total;
    list.forEach((it, i) => { it.draw(x, cy, w, align); cy += hs[i] + gap; });
    return total;
  };

  // ---------- modelos ----------
  if (template === "fundo") {
    const pad = px(80), w = W - pad * 2;
    slide.background = { color: col.primary };
    slide.addImage({ data: photo ? coverImage(photo, W, H, c.photoFocus) : gradientImage(W, H, "#" + col.primary, "#" + col.secondary), x: 0, y: 0, w: inch(W), h: inch(H) });
    slide.addImage({ data: shadeImage(W, H, "#" + col.dark, c.photoShade / 100), x: 0, y: 0, w: inch(W), h: inch(H) });
    stack([badge(col.accent, col.dark), ...texts("FFFFFF", mix("FFFFFF", col.dark, 0.9), wide ? 0.9 : 1.1)], px(36), pad, pad, w);
    stack([price("FFFFFF", mix("FFFFFF", col.dark, 0.65)), cta("FFFFFF", col.primary), footer("FFFFFF", true)], px(40), pad, H - pad, w, "left", "bottom");
  } else if (template === "destaque") {
    const pad = px(80), w = W - pad * 2;
    slide.background = { color: col.primary };
    stack([badge(col.accent, col.dark), ...texts("FFFFFF", mix("FFFFFF", col.primary, 0.85), wide ? 0.9 : 1.15)], px(36), pad, pad, w);
    stack([price("FFFFFF", mix("FFFFFF", col.primary, 0.6)), cta(col.light, col.primary), footer("FFFFFF", true)], px(40), pad, H - pad, w, "left", "bottom");
  } else if (template === "minimal") {
    const pad = px(90), w = W - pad * 2;
    slide.background = { color: col.light };
    const bar: Item = { h: px(10), draw: (x, y) => rect(x, y, px(120), px(10), col.primary) };
    stack([bar, badge("transparent", col.primary), ...texts(col.dark, col.secondary, 1.05)], px(40), pad, pad, w);
    stack([price(col.primary, col.secondary), cta(col.primary, "FFFFFF"), footer(col.dark, false)], px(40), pad, H - pad, w, "left", "bottom");
  } else if (template === "depoimento") {
    const pad = px(90), w = W - pad * 2;
    slide.background = { color: col.light };
    const quote: Item = { h: px(220) * 0.8, draw: (x, y) => text("“", x, y, px(200), px(220), { size: px(220), color: col.primary, font: head, lh: 0.8 }) };
    const hsize = px(c.headline.length > 90 ? 52 : 64);
    const body: Item = { h: 0, fit: (cw) => lines(c.headline, hsize, cw) * hsize * 1.25, draw: (x, y, cw) => text(c.headline, x, y, cw, lines(c.headline, hsize, cw) * hsize * 1.25, { size: hsize, color: col.dark, font: head, lh: 1.25 }) };
    const star = px(52);
    const stars: Item = { h: star, draw: (x, y) => { for (let i = 0; i < 5; i++) slide.addShape(pptx.ShapeType.star5, { x: inch(x + i * (star + px(10))), y: inch(y), w: inch(star), h: inch(star), fill: { color: col.accent }, line: { color: col.accent, width: 0 } }); } };
    const who: Item | null = c.subheadline ? { h: px(38) * 1.3, draw: (x, y, cw) => text(c.subheadline, x, y, cw, px(38) * 1.3, { size: px(38), color: col.secondary, font: bodyF, bold: true }) } : null;
    stack([quote, c.headline ? body : null, stars, who], px(30), pad, pad, w);
    stack([cta(col.primary, "FFFFFF"), footer(col.dark, false)], px(36), pad, H - pad, w, "left", "bottom");
  } else if (template === "gradiente") {
    const pad = px(square ? 56 : 80), gap = px(square ? 30 : 60);
    slide.background = { color: col.primary };
    slide.addImage({ data: gradientImage(W, H, "#" + col.primary, "#" + col.secondary), x: 0, y: 0, w: inch(W), h: inch(H) });
    const size = px(wide ? 420 : tall ? 620 : square ? 300 : 420);
    const items = [badge(col.accent, col.dark), ...texts("FFFFFF", mix("FFFFFF", col.primary, 0.85), square ? 0.8 : 1), price("FFFFFF", mix("FFFFFF", col.primary, 0.6)), cta("FFFFFF", col.primary), footer("FFFFFF", true)];
    const tgap = px(square ? 18 : 28);
    const circle = (x: number, y: number) => { if (photo) slide.addImage({ data: coverImage(photo, size, size, c.photoFocus, { border: px(12), color: "#" + col.accent }), x: inch(x), y: inch(y), w: inch(size), h: inch(size) }); };
    if (wide) {
      const tw = Math.min(px(900), W - pad * 2 - (photo ? size + gap : 0));
      const th = measure(items, tgap, tw).total;
      const totalW = (photo ? size + gap : 0) + tw, x0 = (W - totalW) / 2;
      if (photo) circle(x0, (H - size) / 2);
      stack(items, tgap, x0 + (photo ? size + gap : 0), (H - th) / 2, tw, "left");
    } else {
      const tw = W - pad * 2;
      const th = measure(items, tgap, tw).total;
      const total = (photo ? size + gap : 0) + th, y0 = (H - total) / 2;
      if (photo) circle((W - size) / 2, y0);
      stack(items, tgap, pad, y0 + (photo ? size + gap : 0), tw, "center");
    }
  } else {
    // "foto": foto em cima (ou ao lado, no formato paisagem) e o texto num cartão.
    slide.background = { color: col.light };
    const pw = wide ? Math.round(W * 0.45) : W, ph = wide ? H : Math.round(H * (tall ? 0.5 : 0.46));
    slide.addImage({ data: photo ? coverImage(photo, pw, ph, c.photoFocus) : gradientImage(pw, ph, "#" + col.primary, "#" + col.secondary), x: 0, y: 0, w: inch(pw), h: inch(ph) });
    const pad = px(wide ? 60 : 72);
    if (!wide) rect(0, ph - px(60), W, H - ph + px(60), col.light, px(60));
    const x0 = wide ? pw + pad : pad, y0 = wide ? pad : ph - px(60) + pad, w = (wide ? W - pw : W) - pad * 2;
    stack([badge(col.accent, col.dark), ...texts(col.dark, col.secondary, wide ? 0.85 : 1)], px(26), x0, y0, w);
    stack([price(col.primary, col.secondary), cta(col.primary, "FFFFFF"), footer(col.dark, false)], px(30), x0, H - pad, w, "left", "bottom");
  }
  await pptx.writeFile({ fileName });
}
