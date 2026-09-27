import "server-only";
import { adsReturn, panelSummary, talkToday, waitingReply } from "@/lib/metrics";
import { yesterday } from "@/lib/period";

// Conteúdo do e-mail das 8h: os números de ontem (funções do banco) e as listas de hoje.
export async function dailySummary(clientId: string, now = new Date()) {
  const y = yesterday(now);
  const [s, waiting, talk, ads] = await Promise.all([panelSummary(clientId, y.from, y.to), waitingReply(clientId), talkToday(clientId), adsReturn(clientId, y.from, y.to)]);
  return { day: y.from, summary: s, waiting, talk: talk.slice(0, 8), topAd: ads.find((a) => a.contacts > 0) ?? null };
}
