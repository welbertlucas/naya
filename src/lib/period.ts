// Períodos do painel no fuso da empresa (início incluído, fim excluído). Só datas: os números vêm de lib/metrics.

export const PERIODS = [
  { key: "hoje", label: "Hoje" },
  { key: "ontem", label: "Ontem" },
  { key: "7d", label: "7 dias" },
  { key: "30d", label: "30 dias" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];

const TZ = "America/Sao_Paulo";

// Meia-noite (no fuso de São Paulo) do dia de "now" deslocado em N dias. Brasil sem horário de verão: -03:00.
export function dayStart(now: Date, offsetDays = 0) {
  const ymd = now.toLocaleDateString("en-CA", { timeZone: TZ });
  return new Date(Date.parse(`${ymd}T00:00:00-03:00`) + offsetDays * 86400000);
}

export function panelPeriod(key: string | undefined, now = new Date()) {
  const p = PERIODS.find((x) => x.key === key) ?? PERIODS[3];
  const tomorrow = dayStart(now, 1);
  const range =
    p.key === "hoje" ? { from: dayStart(now), to: tomorrow }
    : p.key === "ontem" ? { from: dayStart(now, -1), to: dayStart(now) }
    : p.key === "7d" ? { from: dayStart(now, -6), to: tomorrow }
    : { from: dayStart(now, -29), to: tomorrow };
  const compare = p.key === "hoje" ? "ontem" : p.key === "ontem" ? "anteontem" : `${p.label} anteriores`;
  return { key: p.key, label: p.label, compare, from: range.from.toISOString(), to: range.to.toISOString() };
}

// "Ontem" do e-mail das 8h.
export const yesterday = (now = new Date()) => ({ from: dayStart(now, -1).toISOString(), to: dayStart(now).toISOString() });
