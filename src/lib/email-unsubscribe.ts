import "server-only";
import { signLink, validLinkToken } from "@/lib/link-secret";
import { UNSUBSCRIBE_PATH } from "@/lib/email-marketing-rules";

// Link de descadastro do e-mail marketing: assinado com HMAC (mesma chave de link das artes: NAYA_LINK_SECRET, ou NAYA_SECRET se ela não existir). Sem validade de
// propósito: o link de um e-mail antigo precisa continuar funcionando. O token vale só para este contato.
const sign = (contactId: string) => signLink(`descadastro-email:${contactId}`);

export function validUnsubscribeToken(contactId: string, token: string | null | undefined): boolean {
  if (!/^[0-9a-f-]{36}$/.test(contactId)) return false;
  return validLinkToken(`descadastro-email:${contactId}`, token);
}
export const unsubscribeUrl = (contactId: string) =>
  `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}${UNSUBSCRIBE_PATH}/${contactId}?t=${sign(contactId)}`;
// Endereço do clique único (RFC 8058): o provedor de e-mail faz um POST aqui, sem abrir página.
export const unsubscribeOneClickUrl = (contactId: string) =>
  `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/api/email/descadastro?c=${contactId}&t=${sign(contactId)}`;
