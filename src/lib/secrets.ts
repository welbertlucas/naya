import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Chaves de IA e tokens da Meta ficam criptografados (AES-256-GCM) com NAYA_SECRET,
// que só existe no servidor. O banco guarda apenas o texto cifrado.

function key() {
  const raw = process.env.NAYA_SECRET;
  if (!raw) throw new Error("NAYA_SECRET não configurado");
  const buf = Buffer.from(raw, "base64");
  if (buf.length !== 32) throw new Error("NAYA_SECRET deve ter 32 bytes em base64");
  return buf;
}

export function encrypt(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

export function decrypt(sealed: string | null | undefined) {
  if (!sealed) return null;
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== "v1") return null;
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

// Texto que a tela mostra quando a chave está salva, mas este ambiente não consegue abri-la (outra NAYA_SECRET, por exemplo).
export const UNREADABLE_SECRET = "indisponível neste ambiente";
const DECRYPT_FAILED = /unable to authenticate data|Unsupported state|Invalid authentication tag|Invalid initialization vector/i;

// Mostra só o fim da chave, para a pessoa reconhecer qual está salva. Chave que não abre (falha de descriptografia) não
// derruba a tela: devolve UNREADABLE_SECRET, sem apagar nem trocar nada. Falta de NAYA_SECRET continua dando erro.
export const maskSecret = (sealed: string | null | undefined) => {
  try {
    const plain = decrypt(sealed);
    return plain ? `•••• ${plain.slice(-4)}` : null;
  } catch (e) {
    if (e instanceof Error && DECRYPT_FAILED.test(e.message)) return UNREADABLE_SECRET;
    throw e;
  }
};
