// F47: regras PURAS (sem rede e sem banco) do alerta do backup do gateway. O observador (gateway-backup-observer.ts) consulta o release do GitHub e
// usa estas funções para decidir se existe um backup que PARECE válido. Tudo que vem do GitHub é dado não confiável: cada campo é validado aqui.
// Repositório e tag são constantes (não são segredo): o único segredo é o token de leitura, lido só pelo observador.
export const GATEWAY_BACKUP_REPO = "welbertlucas/naya-gateway-backups";
export const GATEWAY_BACKUP_TAG = "backups";
export const GATEWAY_BACKUP_MIN_BYTES = 1024; // o script de backup também recusa arquivos menores que isso
export const GATEWAY_BACKUP_VERIFY_LIMIT = 3; // quantos dos mais novos o observador tenta conferir antes de desistir
const FUTURE_SKEW_MS = 5 * 60_000; // data de criação no futuro além disto é descartada (relógio errado ou dado forjado)

const AGE_NAME = /^naya-gateway-\d{8}T\d{6}Z\.dump\.age$/;
const SHA_LINE = /^([0-9a-f]{64}) {2}(naya-gateway-\d{8}T\d{6}Z\.dump\.age)$/;

export type BackupAsset = { id: number; name: string; state: string; size: number; digest: string | null; createdAt: number };
export type BackupCandidate = { age: BackupAsset; sha: BackupAsset };

function toAsset(raw: unknown): BackupAsset | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "number" || !Number.isInteger(r.id) || r.id <= 0) return null;
  if (typeof r.name !== "string" || typeof r.state !== "string") return null;
  if (typeof r.size !== "number" || !Number.isFinite(r.size) || r.size < 0) return null;
  const createdAt = typeof r.created_at === "string" ? Date.parse(r.created_at) : NaN;
  if (Number.isNaN(createdAt)) return null;
  const digest = typeof r.digest === "string" && r.digest ? r.digest : null;
  return { id: r.id, name: r.name, state: r.state, size: r.size, digest, createdAt };
}

/**
 * Backups que parecem válidos pelos METADADOS do release, do mais novo para o mais antigo: o arquivo cifrado com o nome do padrão, estado
 * `uploaded`, tamanho mínimo, data plausível e o `.sha256` irmão também publicado. A conferência do conteúdo do `.sha256` é do observador.
 */
export function listCandidates(release: unknown, nowMs: number): BackupCandidate[] {
  if (!release || typeof release !== "object") return [];
  const raw = (release as Record<string, unknown>).assets;
  if (!Array.isArray(raw)) return [];
  const assets = raw.map(toAsset).filter((a): a is BackupAsset => a !== null);
  const byName = new Map(assets.map((a) => [a.name, a]));
  const out: BackupCandidate[] = [];
  for (const age of assets) {
    if (!AGE_NAME.test(age.name) || age.state !== "uploaded" || age.size < GATEWAY_BACKUP_MIN_BYTES) continue;
    if (age.createdAt > nowMs + FUTURE_SKEW_MS) continue;
    const sha = byName.get(`${age.name}.sha256`);
    if (!sha || sha.state !== "uploaded" || sha.size < 64 || sha.size > 512) continue;
    out.push({ age, sha });
  }
  return out.sort((a, b) => b.age.createdAt - a.age.createdAt);
}

/** Conteúdo do `.sha256` publicado ("<64 hex>  <nome>"): devolve o hash só se o formato e o nome do arquivo baterem. */
export function parseShaFile(text: string, ageName: string): string | null {
  const m = SHA_LINE.exec(text.replace(/\r?\n$/, ""));
  return m && m[2] === ageName ? m[1] : null;
}

/** O GitHub informa o `digest` do asset ("sha256:<hex>"). Sem o campo, não há o que comparar (aceita); com ele, precisa ser igual ao `.sha256`. */
export function digestAgrees(digest: string | null, shaHex: string): boolean {
  if (!digest) return true;
  return digest.toLowerCase() === `sha256:${shaHex}`;
}
