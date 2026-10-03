import "server-only";
import { ImageResponse } from "next/og";
import { loadFont } from "@/lib/art-render";
import { type Brand } from "@/lib/brand-kit";
import { qrDataUrl } from "@/lib/qr";

// Material de divulgação simples pra pesquisa física (QR na recepção, musculação, vestiário...): mesma
// infraestrutura de geração de imagem das artes de campanha (next/og), só que com um layout dedicado —
// título + chamada + QR + instrução — em vez do sistema de ArtContent (feito pra post de rede social, não
// pra cartaz). Sem editor gráfico, sem template escolhível: um layout só, que já cobre o pedido.
export async function renderSurveyPoster({ title, question, url, brand }: { title: string; question: string; url: string; brand: Brand }) {
  const W = 1080, H = 1350;
  const head = brand.fontHeading ?? "Inter", bodyF = brand.fontBody ?? "Inter";
  const fonts = (await Promise.all([...new Set([head, bodyF])].map((f) => loadFont(f).catch(() => loadFont("Inter"))))).flat();
  const col = brand.colors;
  const qr = await qrDataUrl(url);
  // Logo no topo. O fundo do cartaz é a cor principal da marca, então vale a versão "para fundo escuro" (igual às artes); sem ela,
  // o logo normal (feito para fundo claro) vai numa placa branca arredondada, como o QR, para não sumir sobre a cor.
  const logoSrc = brand.logoLightUrl ?? brand.logoUrl;
  const plate = !brand.logoLightUrl && !!brand.logoUrl;
  const el = (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between", width: "100%", height: "100%", background: col.primary, padding: 80, fontFamily: bodyF, textAlign: "center" }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 24 }}>
        {logoSrc ? (
          <div style={{ display: "flex", background: plate ? "#ffffff" : "transparent", borderRadius: 20, padding: plate ? "14px 28px" : 0, marginBottom: 12 }}>
            {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
            <img src={logoSrc} height={90} style={{ objectFit: "contain", maxWidth: 420 }} />
          </div>
        ) : null}
        <div style={{ display: "flex", fontFamily: head, fontWeight: 700, fontSize: 56, lineHeight: 1.1, color: "#ffffff", textTransform: "uppercase" }}>{title}</div>
        <div style={{ display: "flex", fontSize: 38, lineHeight: 1.3, color: "rgba(255,255,255,0.9)", maxWidth: 820 }}>{question}</div>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
      <img src={qr} width={440} height={440} style={{ borderRadius: 24, background: "#ffffff", padding: 24 }} />
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
        <div style={{ display: "flex", fontSize: 34, fontWeight: 700, color: "#ffffff" }}>Aponte a câmera e responda</div>
        {brand.name ? <div style={{ display: "flex", fontSize: 26, color: "rgba(255,255,255,0.75)" }}>{brand.name}</div> : null}
      </div>
    </div>
  );
  return new ImageResponse(el, { width: W, height: H, fonts, headers: { "Cache-Control": "no-store" } });
}
