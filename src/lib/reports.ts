// Relatórios: período escolhido na tela (de/até em datas de São Paulo) e rótulos.
import { addMonths, todayISO } from "@/lib/csv";

export const PERIODS = [
  { key: "mes", label: "Este mês" },
  { key: "mes_passado", label: "Mês passado" },
  { key: "3m", label: "Últimos 3 meses" },
  { key: "6m", label: "Últimos 6 meses" },
  { key: "12m", label: "Últimos 12 meses" },
  { key: "ano", label: "Este ano" },
  { key: "outro", label: "Escolher datas" },
] as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const lastOfMonth = (iso: string) => addDays(addMonths(`${iso.slice(0, 7)}-01`, 1), -1);
export const formatDateBR = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// De/até (datas inclusivas) e o intervalo em horário de São Paulo para o banco (fim exclusivo).
export function reportPeriod(sp: Record<string, string | string[] | undefined>) {
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const today = todayISO();
  const month1 = `${today.slice(0, 7)}-01`;
  let key = get("periodo") ?? "mes";
  let de: string, ate: string;
  if (key === "outro" && DATE.test(get("de") ?? "") && DATE.test(get("ate") ?? "") && get("de")! <= get("ate")!) {
    de = get("de")!; ate = get("ate")!;
  } else if (key === "mes_passado") {
    de = addMonths(month1, -1); ate = lastOfMonth(de);
  } else if (key === "3m" || key === "6m" || key === "12m") {
    de = addMonths(month1, -(Number(key.replace("m", "")) - 1)); ate = today;
  } else if (key === "ano") {
    de = `${today.slice(0, 4)}-01-01`; ate = today;
  } else {
    key = "mes"; de = month1; ate = today;
  }
  if (ate < de) ate = de;
  const days = Math.round((Date.parse(ate) - Date.parse(de)) / 86400000) + 1;
  // Período para comparar: o mesmo trecho do mês (ou do ano) anterior; nos demais, os mesmos dias logo antes.
  let prevDe: string, prevAte: string;
  if (key === "mes" || key === "mes_passado") {
    prevDe = addMonths(de, -1);
    prevAte = key === "mes_passado" ? lastOfMonth(prevDe) : `${prevDe.slice(0, 8)}${String(Math.min(Number(ate.slice(8, 10)), Number(lastOfMonth(prevDe).slice(8, 10)))).padStart(2, "0")}`;
  } else if (key === "ano") {
    prevDe = `${Number(de.slice(0, 4)) - 1}-01-01`;
    prevAte = `${Number(ate.slice(0, 4)) - 1}${ate.slice(4) === "-02-29" ? "-02-28" : ate.slice(4)}`;
  } else {
    prevAte = addDays(de, -1);
    prevDe = addDays(prevAte, -(days - 1));
  }
  const iso = (d: string) => new Date(`${d}T00:00:00-03:00`).toISOString();
  return {
    key, de, ate, days,
    from: iso(de), to: iso(addDays(ate, 1)),
    prevFrom: iso(prevDe), prevTo: iso(addDays(prevAte, 1)),
    prevLabel: `${formatDateBR(prevDe)} a ${formatDateBR(prevAte)}`,
    compareLabel: `o período de ${formatDateBR(prevDe)} a ${formatDateBR(prevAte)}`,
    label: `${formatDateBR(de)} a ${formatDateBR(ate)}`,
    query: key === "outro" ? `periodo=outro&de=${de}&ate=${ate}` : `periodo=${key}`,
  };
}
export type ReportPeriod = ReturnType<typeof reportPeriod>;

export const monthLabel = (ym: string) => {
  const m = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"][Number(ym.slice(5, 7)) - 1];
  return `${m}/${ym.slice(2, 4)}`;
};
export const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

// Variação em relação ao período anterior (null quando não dá para comparar).
export const change = (now: number, before: number) => (before > 0 ? (now - before) / before : null);
