import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Chaves de IA e tokens da Meta ficam criptografados (AES-256-GCM) com NAYA_SECRET,
// que só existe no servidor. O banco guarda apenas o texto cifrado.

// Erro de abertura: o texto não abre com nenhuma chave disponível (outra NAYA_SECRET, texto adulterado ou malformado, versão ou chave
// desconhecida). Diferente de faltar a NAYA_SECRET, que é erro de configuração e continua sendo um Error comum.
export class UndecryptableSecretError extends Error {
  constructor(reason: string) {
    super(`credencial ilegível: ${reason}`);
    this.name = "UndecryptableSecretError";
  }
}

function toKey(raw: string) {
  const buf = Buffer.from(raw, "base64");
  if (buf.length !== 32) throw new Error("NAYA_SECRET deve ter 32 bytes em base64");
  return buf;
}

function key() {
  const raw = process.env.NAYA_SECRET;
  if (!raw) throw new Error("NAYA_SECRET não configurado");
  return toKey(raw);
}

// Chaves que podem abrir um texto, a atual primeiro. NAYA_SECRET_PREVIOUS (opcional) só existe durante uma rotação, para ler o que ainda está
// cifrado com a chave antiga. Só leitura: a escrita usa sempre a atual. Uma PREVIOUS inválida é ignorada (a atual inválida continua sendo erro).
function readKeys(): Buffer[] {
  const keys = [key()];
  const prev = process.env.NAYA_SECRET_PREVIOUS;
  if (prev) {
    try { keys.push(toKey(prev)); } catch { /* ignorada */ }
  }
  return keys;
}

// Identificador de chave (formato v2): só indica QUAL chave tentar. Não prova nada sobre o conteúdo.
// A autenticidade vem da tag do GCM, e o kid entra como dado autenticado (AAD): trocar o kid de um texto invalida a tag.
export const keyId = (k: Buffer) => createHash("sha256").update("naya-kid-v1").update(k).digest("hex").slice(0, 12);
export const v2Aad = (kid: string) => Buffer.from(`naya:v2:${kid}`);

// kid da NAYA_SECRET atual (para saber se um registro já está na chave atual). Erro de configuração se ela faltar ou estiver errada.
export const currentKeyId = () => keyId(key());

// Grava sempre v2 (v2.kid.iv.tag.dados) com a NAYA_SECRET atual: o kid é o da chave que cifrou e entra como AAD do GCM. Todos os caminhos que gravam
// em public.secrets (configurações de IA e canal, provisionamento do gateway, scripts do ensaio) passam por esta função. Os registros v1 que já existem
// NÃO são tocados: continuam abrindo na leitura e só mudam quando alguém os regravar ou numa recifragem (que não existe ainda).
export function encrypt(plain: string) {
  const k = key();
  const kid = keyId(k);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  cipher.setAAD(v2Aad(kid));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v2", kid, iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

function open(k: Buffer, iv: string, tag: string, data: string, aad?: Buffer) {
  const decipher = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64"));
  if (aad) decipher.setAAD(aad);
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

// Lê v1 (v1.iv.tag.dados, sem identificador: tenta cada chave disponível e vale a que autenticar) e v2 (v2.kid.iv.tag.dados: tenta só a chave
// de mesmo kid, com o kid autenticado). A escrita é v2; v1 só existe nos registros antigos. Versão desconhecida continua devolvendo null.
export function decrypt(sealed: string | null | undefined) {
  if (!sealed) return null;
  const parts = sealed.split(".");
  if (parts[0] === "v1") {
    const keys = readKeys(); // falta/formato da NAYA_SECRET: erro de configuração, não de credencial
    if (parts.length !== 4) throw new UndecryptableSecretError("formato v1 inválido");
    for (const k of keys) {
      try { return open(k, parts[1], parts[2], parts[3]); } catch { /* tenta a próxima chave */ }
    }
    throw new UndecryptableSecretError("não abre com a chave deste ambiente");
  }
  if (parts[0] === "v2") {
    const keys = readKeys();
    if (parts.length !== 5 || !/^[0-9a-f]{12}$/.test(parts[1])) throw new UndecryptableSecretError("formato v2 inválido");
    const k = keys.find((c) => keyId(c) === parts[1]);
    if (!k) throw new UndecryptableSecretError("chave não disponível neste ambiente");
    try { return open(k, parts[2], parts[3], parts[4], v2Aad(parts[1])); } catch { throw new UndecryptableSecretError("não autenticou"); }
  }
  return null;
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
    if (e instanceof UndecryptableSecretError || (e instanceof Error && DECRYPT_FAILED.test(e.message))) return UNREADABLE_SECRET;
    throw e;
  }
};
