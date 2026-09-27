import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// Link público da arte (para a campanha de WhatsApp e a importação no Canva): assinado, não dá para adivinhar.
const sign = (id: string, format: string) => createHmac("sha256", process.env.NAYA_SECRET ?? "").update(`arte:${id}:${format}`).digest("base64url").slice(0, 32);
export const artPublicUrl = (id: string, format: string) =>
  `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/arte/${id}?f=${format}&t=${sign(id, format)}`;
export function validArtSignature(id: string, format: string, token: string | null) {
  if (!token || !process.env.NAYA_SECRET) return false;
  const a = Buffer.from(sign(id, format)), b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
