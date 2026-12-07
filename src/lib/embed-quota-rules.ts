// F66: teto diário de chamadas de vetores do Cérebro por empresa (decisão do dono, 07/12/2026: 1.000 por dia). A chave dos vetores é da Naya (D0):
// sem teto, uma empresa podia gastar a cota grátis de todas. Passando do teto, a busca segue só por palavras e os trechos novos esperam o dia seguinte.
export const EMBED_DAILY_CAP = 1000;

// Começo do dia em São Paulo (UTC-3, sem horário de verão desde 2019), em ISO: o "dia" do teto é o do Brasil, não o do servidor.
export function saoPauloDayStart(now: Date): string {
  const sp = new Date(now.getTime() - 3 * 3600000);
  return `${sp.toISOString().slice(0, 10)}T03:00:00.000Z`;
}

export const embedFits = (usedToday: number, cap = EMBED_DAILY_CAP) => usedToday < cap;
