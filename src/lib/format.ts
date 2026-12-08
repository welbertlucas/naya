const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const int = new Intl.NumberFormat("pt-BR");
const pct = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 });

export const formatBRL = (value: number) => brl.format(value);
export const formatInt = (value: number) => int.format(value);
export const formatPct = (part: number, total: number) => (total > 0 ? pct.format(part / total) : "—");
export const formatMultiple = (value: number) => `${oneDecimal.format(value)}×`;

export const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

export const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });

// Tempo relativo curto para listas que mudam o dia todo (respostas de pesquisa, feed de atividade):
// "há 5 min", "há 2h", "ontem", "há 6 dias" e, depois de uma semana, a data normal (formatDay).
export const formatRelative = (iso: string) => {
  const diffMs = Date.now() - new Date(iso).getTime();
  const min = Math.round(diffMs / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h}h`;
  const d = Math.round(h / 24);
  if (d === 1) return "ontem";
  if (d < 7) return `há ${d} dias`;
  return formatDay(iso);
};

// Duração em segundos para ler: "20 s", "11 min", "1 h 05 min".
export const formatDuration = (s: number | null | undefined) => {
  if (s === null || s === undefined) return "—";
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  const h = Math.floor(s / 3600);
  return `${h} h ${String(Math.round((s % 3600) / 60)).padStart(2, "0")} min`;
};

// Só a palavra, no singular ou no plural conforme o número (zero usa plural). O número fica por conta de quem chama.
export const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
