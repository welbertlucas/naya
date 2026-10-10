import "server-only";
import { signLink, validLinkToken } from "@/lib/link-secret";

// Link público da arte (para a campanha de WhatsApp e a importação no Canva): assinado, não dá para adivinhar.
const sign = (id: string, format: string) => signLink(`arte:${id}:${format}`);
export const artPublicUrl = (id: string, format: string) =>
  `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/arte/${id}?f=${format}&t=${sign(id, format)}`;
export function validArtSignature(id: string, format: string, token: string | null) {
  return validLinkToken(`arte:${id}:${format}`, token);
}
