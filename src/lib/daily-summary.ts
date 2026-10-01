import "server-only";
import { adsReturn, type Db, panelSummary, talkToday, waitingReply } from "@/lib/metrics";
import { yesterday } from "@/lib/period";

// Conteúdo do e-mail do resumo diário: os números de ontem (funções do banco) e as listas de hoje.
// "timezone": de CADA empresa (nunca fixo) — quem decide isso é quem chama (painel: sessão; cron: client admin).
// "db": opcional — sem ele, cria uma sessão (uso de dentro do painel); o cron do resumo passa o client admin, já
// que não há sessão/cookie nenhuma rodando numa chamada de servidor pra servidor.
export async function dailySummary(clientId: string, now = new Date(), timezone?: string, db?: Db) {
  const y = yesterday(now, timezone);
  const [s, waiting, talk, ads] = await Promise.all([
    panelSummary(clientId, y.from, y.to, db),
    waitingReply(clientId, db),
    talkToday(clientId, db),
    adsReturn(clientId, y.from, y.to, db),
  ]);
  return { day: y.from, summary: s, waiting, talk: talk.slice(0, 8), topAd: ads.find((a) => a.contacts > 0) ?? null };
}
