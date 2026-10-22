import "server-only";
import { type Db, panelSummary, talkToday, waitingReply } from "@/lib/metrics";
import { yesterday } from "@/lib/period";
import { talkWithoutAgenda } from "@/lib/daily-summary-rules";
import { moduleAllowed } from "@/lib/module-access-data";

// Conteúdo do e-mail do resumo diário: os números de ontem (funções do banco) e as listas de hoje.
// "timezone": de CADA empresa (nunca fixo) — quem decide isso é quem chama (painel: sessão; cron: client admin).
// "db": opcional — sem ele, cria uma sessão (uso de dentro do painel); o cron do resumo passa o client admin, já
// que não há sessão/cookie nenhuma rodando numa chamada de servidor pra servidor.
export async function dailySummary(clientId: string, now = new Date(), timezone?: string, db?: Db) {
  const y = yesterday(now, timezone);
  const [s, waiting, talk, agenda] = await Promise.all([
    panelSummary(clientId, y.from, y.to, db),
    waitingReply(clientId, db),
    talkToday(clientId, db),
    moduleAllowed(clientId, "agenda", "summary:daily"), // Agenda como módulo comercial: desligada, o resumo não fala de agendamento
  ]);
  return { day: y.from, summary: s, waiting, talk: (agenda ? talk : talkWithoutAgenda(talk)).slice(0, 8), agenda };
}
