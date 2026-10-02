import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { type ArtContent, FORMATS, type FormatKey, type TemplateKey } from "@/lib/arts";
import { type Brand, FONTS, fontSlug } from "@/lib/brand-kit";

const artFileUrl = (path: string) => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/artes/${path}`;

// Desenha a arte (PNG) com o kit da marca. Satori só entende flexbox: toda caixa com mais de um filho é flex.

type Font = { name: string; data: ArrayBuffer; weight: 400 | 700; style: "normal" };
const cache = new Map<string, Promise<Font[]>>();

// Fontes do kit da marca: arquivos locais em public/fonts (sem depender do Google). Ficam em memória.
// Se o arquivo não estiver no pacote da função, busca no próprio site.
export function loadFont(family: string): Promise<Font[]> {
  if (!FONTS.includes(family)) return Promise.reject(new Error(`Fonte ${family} fora da lista`));
  if (!cache.has(family)) {
    cache.set(family, Promise.all(([400, 700] as const).map(async (weight) => {
      const file = `${fontSlug(family)}-${weight}.woff`;
      const buf = await readFile(join(process.cwd(), "public", "fonts", file)).catch(async () => {
        const res = await fetch(`${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/fonts/${file}`);
        if (!res.ok) throw new Error(`Fonte ${family} indisponível`);
        return Buffer.from(await res.arrayBuffer());
      });
      return { name: family, weight, style: "normal" as const, data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer };
    })).catch((e) => { cache.delete(family); throw e; }));
  }
  return cache.get(family)!;
}

const photoUrl = (p: string | null) => (!p ? null : /^https?:\/\//.test(p) ? p : artFileUrl(p));

export async function renderArt({ content: c, template, format, brand, headers }: { content: ArtContent; template: TemplateKey; format: FormatKey; brand: Brand; headers?: Record<string, string> }) {
  const { w: W, h: H } = FORMATS[format];
  const s = format === "paisagem" ? 0.62 : W / 1080;
  const wide = format === "paisagem";
  const tall = format === "stories";
  const col = brand.colors;
  const head = brand.fontHeading ?? "Inter", bodyF = brand.fontBody ?? "Inter";
  const fonts = (await Promise.all([...new Set([head, bodyF])].map((f) => loadFont(f).catch(() => loadFont("Inter"))))).flat();
  const photo = photoUrl(c.photo);
  const focus = `${c.photoFocus.x}% ${c.photoFocus.y}%`; // ponto da foto que o recorte preserva
  const contacts = c.showContacts ? [brand.instagram ? `@${brand.instagram}` : null, brand.whatsapp, brand.site].filter(Boolean).join("  ·  ") : "";
  const logo = c.showLogo ? brand.logoUrl : null;
  const logoLight = c.showLogo ? brand.logoLightUrl ?? null : null;
  const px = (n: number) => Math.round(n * s);

  const Badge = ({ bg, color, center }: { bg: string; color: string; center?: boolean }) => (c.badge ? <div style={{ display: "flex", alignSelf: center ? "center" : "flex-start", background: bg, color, fontSize: px(30), fontWeight: 700, padding: bg === "transparent" ? 0 : `${px(10)}px ${px(26)}px`, borderRadius: px(40), letterSpacing: 2, textTransform: "uppercase" }}>{c.badge}</div> : null);
  const Price = ({ color, muted }: { color: string; muted: string }) => (c.price ? (
    <div style={{ display: "flex", alignItems: "flex-end", gap: px(18) }}>
      {c.oldPrice ? <div style={{ display: "flex", fontSize: px(36), color: muted, textDecoration: "line-through" }}>{c.oldPrice}</div> : null}
      <div style={{ display: "flex", fontSize: px(84), fontWeight: 700, color, fontFamily: head, lineHeight: 1 }}>{c.price}</div>
    </div>
  ) : null);
  const Cta = ({ bg, color, center }: { bg: string; color: string; center?: boolean }) => (c.cta ? <div style={{ display: "flex", alignSelf: center ? "center" : "flex-start", background: bg, color, fontSize: px(36), fontWeight: 700, padding: `${px(22)}px ${px(44)}px`, borderRadius: px(60) }}>{c.cta}</div> : null);
  const Footer = ({ color, light }: { color: string; light?: boolean }) => {
    const l = light ? logoLight ?? logo : logo;
    if (!contacts && !l) return null;
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: px(20), width: "100%" }}>
        <div style={{ display: "flex", fontSize: px(26), color, opacity: 0.85 }}>{contacts || c.footer}</div>
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
        {l ? <img src={l} height={px(80)} style={{ objectFit: "contain", maxWidth: px(320) }} /> : null}
      </div>
    );
  };
  const Texts = ({ color, sub, big = 1, center }: { color: string; sub: string; big?: number; center?: boolean }) => (
    <div style={{ display: "flex", flexDirection: "column", gap: px(18), alignItems: center ? "center" : "flex-start", textAlign: center ? "center" : "left" }}>
      {c.headline ? <div style={{ display: "flex", fontFamily: head, fontWeight: 700, fontSize: px((c.headline.length > 40 ? 70 : 88) * big), lineHeight: 1.08, color }}>{c.headline}</div> : null}
      {c.subheadline ? <div style={{ display: "flex", fontSize: px(40), lineHeight: 1.25, color: sub }}>{c.subheadline}</div> : null}
      {c.body ? <div style={{ display: "flex", fontSize: px(32), lineHeight: 1.35, color: sub }}>{c.body}</div> : null}
    </div>
  );

  let el: React.ReactElement;
  if (template === "fundo") {
    // Foto ocupando a arte toda, escurecida de cima para baixo (mais embaixo, onde ficam preço e botão).
    const shade = c.photoShade / 100;
    const rgb = [1, 3, 5].map((i) => parseInt(col.dark.slice(i, i + 2), 16)).join(",");
    el = (
      <div style={{ display: "flex", position: "relative", width: "100%", height: "100%", background: `linear-gradient(135deg, ${col.primary}, ${col.secondary})`, fontFamily: bodyF }}>
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
        {photo ? <img src={photo} width={W} height={H} style={{ position: "absolute", top: 0, left: 0, objectFit: "cover", objectPosition: focus }} /> : null}
        <div style={{ display: "flex", position: "absolute", top: 0, left: 0, width: W, height: H, backgroundImage: `linear-gradient(to bottom, rgba(${rgb},${(shade * 0.55).toFixed(2)}), rgba(${rgb},${Math.min(0.95, shade * 1.3).toFixed(2)}))` }} />
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", position: "relative", width: "100%", height: "100%", padding: px(80) }}>
          <div style={{ display: "flex", flexDirection: "column", gap: px(36) }}>
            <Badge bg={col.accent} color={col.dark} />
            <Texts color="#ffffff" sub="rgba(255,255,255,0.9)" big={wide ? 0.9 : 1.1} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: px(40) }}>
            <Price color="#ffffff" muted="rgba(255,255,255,0.65)" />
            <Cta bg="#ffffff" color={col.primary} />
            <Footer color="#ffffff" light />
          </div>
        </div>
      </div>
    );
  } else if (template === "destaque") {
    el = (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", background: col.primary, padding: px(80), fontFamily: bodyF }}>
        <div style={{ display: "flex", flexDirection: "column", gap: px(36) }}>
          <Badge bg={col.accent} color={col.dark} />
          <Texts color="#ffffff" sub="rgba(255,255,255,0.85)" big={wide ? 0.9 : 1.15} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: px(40) }}>
          <Price color="#ffffff" muted="rgba(255,255,255,0.6)" />
          <Cta bg={col.light} color={col.primary} />
          <Footer color="#ffffff" light />
        </div>
      </div>
    );
  } else if (template === "gradiente") {
    const square = format === "quadrado";
    const size = px(wide ? 420 : tall ? 620 : square ? 300 : 420);
    el = (
      <div style={{ display: "flex", flexDirection: wide ? "row" : "column", alignItems: "center", justifyContent: "center", gap: px(square ? 30 : 60), width: "100%", height: "100%", backgroundImage: `linear-gradient(135deg, ${col.primary}, ${col.secondary})`, padding: px(square ? 56 : 80), fontFamily: bodyF }}>
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
        {photo ? <img src={photo} width={size} height={size} style={{ objectFit: "cover", objectPosition: focus, borderRadius: size, border: `${px(12)}px solid ${col.accent}` }} /> : null}
        <div style={{ display: "flex", flexDirection: "column", alignItems: wide ? "flex-start" : "center", gap: px(square ? 18 : 28), textAlign: wide ? "left" : "center", maxWidth: wide ? px(900) : "100%" }}>
          <Badge bg={col.accent} color={col.dark} center={!wide} />
          <Texts color="#ffffff" sub="rgba(255,255,255,0.85)" center={!wide} big={square ? 0.8 : 1} />
          <Price color="#ffffff" muted="rgba(255,255,255,0.6)" />
          <Cta bg="#ffffff" color={col.primary} center={!wide} />
          <Footer color="#ffffff" light />
        </div>
      </div>
    );
  } else if (template === "minimal") {
    el = (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", background: col.light, padding: px(90), fontFamily: bodyF }}>
        <div style={{ display: "flex", flexDirection: "column", gap: px(40) }}>
          <div style={{ display: "flex", width: px(120), height: px(10), background: col.primary }} />
          <Badge bg="transparent" color={col.primary} />
          <Texts color={col.dark} sub={col.secondary} big={1.05} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: px(40) }}>
          <Price color={col.primary} muted={col.secondary} />
          <Cta bg={col.primary} color="#ffffff" />
          <Footer color={col.dark} />
        </div>
      </div>
    );
  } else if (template === "depoimento") {
    el = (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", background: col.light, padding: px(90), fontFamily: bodyF }}>
        <div style={{ display: "flex", flexDirection: "column", gap: px(30) }}>
          <div style={{ display: "flex", fontSize: px(220), lineHeight: 0.8, color: col.primary, fontFamily: head }}>“</div>
          <div style={{ display: "flex", fontSize: px(c.headline.length > 90 ? 52 : 64), lineHeight: 1.25, color: col.dark, fontFamily: head }}>{c.headline}</div>
          <div style={{ display: "flex", gap: px(10) }}>
            {[0, 1, 2, 3, 4].map((i) => (
              <svg key={i} width={px(52)} height={px(52)} viewBox="0 0 24 24"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" fill={col.accent} /></svg>
            ))}
          </div>
          {c.subheadline ? <div style={{ display: "flex", fontSize: px(38), fontWeight: 700, color: col.secondary }}>{c.subheadline}</div> : null}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: px(36) }}>
          <Cta bg={col.primary} color="#ffffff" />
          <Footer color={col.dark} />
        </div>
      </div>
    );
  } else {
    // "foto": foto em cima (ou ao lado, no formato paisagem) e o texto num cartão.
    const photoBox = photo
      // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
      ? <img src={photo} width={wide ? Math.round(W * 0.45) : W} height={wide ? H : Math.round(H * (tall ? 0.5 : 0.46))} style={{ objectFit: "cover", objectPosition: focus }} />
      : <div style={{ display: "flex", width: wide ? Math.round(W * 0.45) : W, height: wide ? H : Math.round(H * (tall ? 0.5 : 0.46)), backgroundImage: `linear-gradient(135deg, ${col.primary}, ${col.secondary})` }} />;
    el = (
      <div style={{ display: "flex", flexDirection: wide ? "row" : "column", width: "100%", height: "100%", background: col.light, fontFamily: bodyF }}>
        {photoBox}
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flex: 1, gap: px(30), padding: px(wide ? 60 : 72), background: col.light, marginTop: wide ? 0 : -px(60), borderTopLeftRadius: wide ? 0 : px(60), borderTopRightRadius: wide ? 0 : px(60) }}>
          <div style={{ display: "flex", flexDirection: "column", gap: px(26) }}>
            <Badge bg={col.accent} color={col.dark} />
            <Texts color={col.dark} sub={col.secondary} big={wide ? 0.85 : 1} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: px(30) }}>
            <Price color={col.primary} muted={col.secondary} />
            <Cta bg={col.primary} color="#ffffff" />
            <Footer color={col.dark} />
          </div>
        </div>
      </div>
    );
  }
  return new ImageResponse(el, { width: W, height: H, fonts, headers: { "Cache-Control": "no-store", ...headers } });
}
