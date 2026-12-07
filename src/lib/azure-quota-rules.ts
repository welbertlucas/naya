// F66: tetos mensais de voz e tradução (Azure, chave e conta da Naya para todas as empresas), abaixo das cotas grátis.
// Teto geral (todas as empresas juntas) e teto por empresa (20% do geral, decisão do dono em 07/12/2026), para uma empresa não gastar
// a cota de todas. No teto, nada quebra: a fala vira resposta escrita, a tradução não acontece e o áudio sem transcrição vai para a equipe.

export const SPEECH_MONTHLY_CAP = 450_000; // caracteres de fala (cota grátis: 500 mil)
export const TRANSLATE_MONTHLY_CAP = 1_900_000; // caracteres traduzidos (cota grátis: 2 milhões)
export const LISTEN_MONTHLY_CAP_MS = 4.5 * 3600 * 1000; // áudio ouvido (cota grátis: 5 horas)
export const CLIENT_SHARE = 0.2; // cada empresa usa até 20% de cada teto geral

export type AzureUsage = { speechChars: number; listenMs: number; translationChars: number };
export type AzureKind = "speech" | "listen" | "translation";

const FIELD: Record<AzureKind, keyof AzureUsage> = { speech: "speechChars", listen: "listenMs", translation: "translationChars" };
const CAP: Record<AzureKind, number> = { speech: SPEECH_MONTHLY_CAP, listen: LISTEN_MONTHLY_CAP_MS, translation: TRANSLATE_MONTHLY_CAP };

export const clientCap = (kind: AzureKind) => Math.floor(CAP[kind] * CLIENT_SHARE);

// Cabe mais "amount" (caracteres ou milissegundos) sem passar do teto geral nem do da empresa?
export function fitsQuota(kind: AzureKind, all: AzureUsage, mine: AzureUsage, amount: number): boolean {
  const f = FIELD[kind];
  return all[f] + amount <= CAP[kind] && mine[f] + amount <= clientCap(kind);
}
