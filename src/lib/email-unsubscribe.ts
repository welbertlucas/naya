import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { UNSUBSCRIBE_PATH } from "@/lib/email-marketing-rules";

// Link de descadastro do e-mail marketing: assinado com HMAC (mesmo padrão NAYA_SECRET das artes). Sem validade de
// propósito: o link de um e-mail antigo precisa continuar funcionando. O token vale só para este contato.
const sign = (contactId: string) => createHmac("sha256", process.env.NAYA_SECRET ?? "").update(`descadastro-email:${contactId}`).digest("base64url").slice(0, 32);

export function validUnsubscribeToken(contactId: string, token: string | null | undefined): boolean {
  if (!token || !process.env.NAYA_SECRET || !/^[0-9a-f-]{36}$/.test(contactId)) return false;
  const a = Buffer.from(sign(contactId)), b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
export const unsubscribeUrl = (contactId: string) =>
  `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}${UNSUBSCRIBE_PATH}/${contactId}?t=${sign(contactId)}`;
// Endereço do clique único (RFC 8058): o provedor de e-mail faz um POST aqui, sem abrir página.
export const unsubscribeOneClickUrl = (contactId: string) =>
  `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/api/email/descadastro?c=${contactId}&t=${sign(contactId)}`;
