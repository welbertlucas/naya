import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// Chave dos links assinados (arte pública, descadastro de e-mail, senha de verificação do webhook da Meta).
// Fica separada da NAYA_SECRET, que cifra credenciais: assim a NAYA_SECRET pode ser rotacionada sem invalidar links já enviados.
// NAYA_LINK_SECRET é opcional. Sem ela, tudo segue assinado com a NAYA_SECRET, igual a antes.
// Para assinar e verificar com ela depois de uma rotação, cadastre NAYA_LINK_SECRET com o valor que a NAYA_SECRET tinha antes de trocá-la.
const set = (v: string | undefined) => (v ? v : null);

// Assina com a NAYA_LINK_SECRET se existir; senão com a NAYA_SECRET. null = nenhuma das duas configurada.
export const linkSigningSecret = () => set(process.env.NAYA_LINK_SECRET) ?? set(process.env.NAYA_SECRET);

// Chaves que ainda valem na verificação, na ordem de preferência: um link emitido com a NAYA_SECRET (antes de existir
// NAYA_LINK_SECRET) continua abrindo enquanto a NAYA_SECRET atual for a mesma.
export function linkVerifySecrets(): string[] {
  const all = [set(process.env.NAYA_LINK_SECRET), set(process.env.NAYA_SECRET)].filter((s): s is string => s !== null);
  return [...new Set(all)];
}

const mac = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("base64url").slice(0, 32);

// Token de link para `data` (ex.: "arte:<id>:<formato>"). Sem nenhuma chave configurada assina com chave vazia, como sempre
// foi; a verificação abaixo recusa nesse caso.
export const signLink = (data: string) => mac(linkSigningSecret() ?? "", data);

export function validLinkToken(data: string, token: string | null | undefined): boolean {
  if (!token) return false;
  const given = Buffer.from(token);
  let ok = false;
  for (const secret of linkVerifySecrets()) {
    const want = Buffer.from(mac(secret, data));
    if (want.length === given.length && timingSafeEqual(want, given)) ok = true; // sem parar no primeiro: tempo não depende de qual chave bateu
  }
  return ok;
}
