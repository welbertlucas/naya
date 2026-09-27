// Marca usada nos relatórios e apresentações. Sem kit da empresa, vale o padrão Naya.ia.
import type { CSSProperties } from "react";

export type BrandColors = { primary: string; secondary: string; accent: string; dark: string; light: string };
export type Brand = {
  custom: boolean;
  name: string | null;
  slogan: string | null;
  logoUrl: string | null;
  logoLightUrl: string | null;
  colors: BrandColors;
  fontHeading: string | null;
  fontBody: string | null;
  photos: { path: string; url: string }[];
  instagram: string | null;
  site: string | null;
  whatsapp: string | null;
};

export const NAYA_COLORS: BrandColors = { primary: "#6B46E5", secondary: "#15201B", accent: "#B9A4FF", dark: "#15201B", light: "#F7F6FC" };
export const NAYA_BRAND: Brand = {
  custom: false, name: null, slogan: null, logoUrl: null, logoLightUrl: null, colors: NAYA_COLORS,
  fontHeading: null, fontBody: null, photos: [], instagram: null, site: null, whatsapp: null,
};

export const COLOR_LABELS: Record<keyof BrandColors, string> = {
  primary: "Cor principal", secondary: "Cor secundária", accent: "Cor de destaque", dark: "Fundo escuro", light: "Fundo claro",
};

// Fontes do Google Fonts (também existem no Canva).
export const FONTS = ["Inter", "Montserrat", "Poppins", "DM Sans", "Nunito", "Raleway", "Roboto", "Lato", "Playfair Display", "Lora", "Merriweather", "Oswald", "Bebas Neue", "Josefin Sans", "Quicksand", "Cormorant Garamond"];
export const googleFontsHref = (fonts: (string | null)[]) => {
  const list = [...new Set(fonts.filter((f): f is string => !!f && FONTS.includes(f)))];
  return list.length ? `https://fonts.googleapis.com/css2?${list.map((f) => `family=${f.replace(/ /g, "+")}:wght@400;600;700`).join("&")}&display=swap` : null;
};

export const brandFileUrl = (path: string) => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/marca/${path}`;
export const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);

// Variáveis CSS usadas pelos slides e pelas artes.
export function brandVars(b: Brand): CSSProperties {
  return {
    "--b-primary": b.colors.primary, "--b-secondary": b.colors.secondary, "--b-accent": b.colors.accent,
    "--b-dark": b.colors.dark, "--b-light": b.colors.light,
    "--b-font-h": b.fontHeading ? `"${b.fontHeading}", sans-serif` : "var(--font-display, inherit)",
    "--b-font": b.fontBody ? `"${b.fontBody}", sans-serif` : "inherit",
  } as CSSProperties;
}

// Monta o kit a partir da linha do banco.
export function toBrand(row: Record<string, unknown> | null | undefined): Brand {
  if (!row) return NAYA_BRAND;
  const c = (row.colors ?? {}) as Partial<BrandColors>;
  const pick = (k: keyof BrandColors) => (isHex(c[k]) ? c[k]! : NAYA_COLORS[k]);
  const str = (k: string) => (typeof row[k] === "string" && (row[k] as string).trim() ? (row[k] as string).trim() : null);
  const hasAny = !!(str("logo_path") || Object.values(c).some(isHex) || str("font_heading") || str("display_name"));
  return {
    custom: hasAny,
    name: str("display_name"), slogan: str("slogan"),
    logoUrl: str("logo_path") ? brandFileUrl(str("logo_path")!) : null,
    logoLightUrl: str("logo_light_path") ? brandFileUrl(str("logo_light_path")!) : null,
    colors: { primary: pick("primary"), secondary: pick("secondary"), accent: pick("accent"), dark: pick("dark"), light: pick("light") },
    fontHeading: FONTS.includes(str("font_heading") ?? "") ? str("font_heading") : null,
    fontBody: FONTS.includes(str("font_body") ?? "") ? str("font_body") : null,
    photos: ((row.photos as string[] | null) ?? []).map((p) => ({ path: p, url: brandFileUrl(p) })),
    instagram: str("instagram"), site: str("site"), whatsapp: str("whatsapp"),
  };
}
