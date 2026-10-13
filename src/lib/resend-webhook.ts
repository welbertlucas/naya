import { createHmac, timingSafeEqual } from "node:crypto";

// F20: webhook do Resend (assinado pelo Svix). Verificação feita aqui, sem dependência nova:
// conteúdo assinado = `${svix-id}.${svix-timestamp}.${corpo cru}`, HMAC-SHA256 com a chave do segredo `whsec_<base64>`,
// resultado em base64; o cabeçalho svix-signature traz uma ou mais assinaturas `v1,<base64>` separadas por espaço.
export const SVIX_TOLERANCE_SECONDS = 5 * 60;

export type SvixInput = { id: string | null; timestamp: string | null; signature: string | null; body: string; secret: string; nowMs?: number };

export function verifySvixSignature({ id, timestamp, signature, body, secret, nowMs = Date.now() }: SvixInput): boolean {
  if (!id || !timestamp || !signature || !secret) return false;
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowMs / 1000 - ts) > SVIX_TOLERANCE_SECONDS) return false; // fora da janela: repetição de evento antigo
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  if (key.length === 0) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export type SuppressionEvent = { reason: "bounce" | "complaint"; emails: string[] };

// Só o que suprime: bounce PERMANENTE e reclamação de spam. Bounce temporário/indefinido (caixa cheia, servidor fora) e os demais eventos são ignorados.
export function suppressionFromEvent(event: unknown): SuppressionEvent | null {
  if (!event || typeof event !== "object") return null;
  const { type, data } = event as { type?: unknown; data?: { to?: unknown; bounce?: { type?: unknown } } };
  if (!data || typeof data !== "object") return null;
  let reason: SuppressionEvent["reason"];
  if (type === "email.bounced") {
    if (typeof data.bounce?.type !== "string" || data.bounce.type.toLowerCase() !== "permanent") return null;
    reason = "bounce";
  } else if (type === "email.complained") reason = "complaint";
  else return null;
  const emails = [...new Set((Array.isArray(data.to) ? data.to : []).map(addressOf).filter((e): e is string => !!e))];
  return emails.length ? { reason, emails } : null;
}

// "Nome <a@b.com>" ou "a@b.com" -> "a@b.com" em minúsculas; qualquer outra coisa não vira endereço.
function addressOf(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = v.match(/<([^<>]+)>\s*$/);
  const a = (m ? m[1] : v).trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+$/.test(a) && a.length <= 254 ? a : null;
}

// ilike sem curinga: "_" e "%" do endereço valem como letras.
export const likeExact = (s: string) => s.replace(/[\\%_]/g, "\\$&");
