// Períodos do painel no fuso da empresa (início incluído, fim excluído). Só datas: os números vêm de lib/metrics.

export const PERIODS = [
  { key: "hoje", label: "Hoje" },
  { key: "ontem", label: "Ontem" },
  { key: "7d", label: "7 dias" },
  { key: "30d", label: "30 dias" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];

const TZ = "America/Sao_Paulo"; // padrão: toda empresa está neste fuso hoje, mas a conta abaixo funciona pra qualquer um

// Quanto um fuso está deslocado de UTC num instante (em ms) — não um valor fixo como "-03:00", porque isso só
// vale pro Brasil (sem horário de verão); outro fuso pode ter um deslocamento diferente, ou mudar ao longo do
// ano. Formata o instante no fuso pedido e compara com o mesmo instante tratado como UTC.
function tzOffsetMs(instant: Date, timezone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(instant).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return asUtc - instant.getTime();
}

// Meia-noite (no fuso informado) do dia de "now" deslocado em N dias. Sem fuso, usa São Paulo (todo o resto do
// projeto que já chama esta função sem passar fuso continua com o resultado idêntico ao de antes).
export function dayStart(now: Date, offsetDays = 0, timezone: string = TZ) {
  const ymd = now.toLocaleDateString("en-CA", { timeZone: timezone });
  const guess = new Date(`${ymd}T00:00:00Z`); // meia-noite local, tratada (de propósito, por enquanto) como se fosse UTC
  const real = new Date(guess.getTime() - tzOffsetMs(guess, timezone)); // corrige pro instante UTC de verdade
  return new Date(real.getTime() + offsetDays * 86400000);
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

// "Ontem" do resumo diário por e-mail, no fuso de CADA empresa (nunca fixo em São Paulo).
export const yesterday = (now = new Date(), timezone: string = TZ) => ({ from: dayStart(now, -1, timezone).toISOString(), to: dayStart(now, 0, timezone).toISOString() });

// Instante N dias atrás, pronto pra comparar com created_at (.gte/.lt). "now" por fora (padrão: new Date())
// pra chamadas em componente de servidor nunca instanciarem a data direto no corpo do componente — o lint de
// pureza dos Server Components barra Date.now()/new Date() ali, mas não dentro de uma função importada como esta.
export const daysAgoIso = (n: number, now = new Date()) => new Date(now.getTime() - n * 86400000).toISOString();

// Filtro de período da Visão geral do NPS (botão "Período"): janelas maiores que as do painel, mais o
// intervalo customizado (de/ate como AAAA-MM-DD, os dois dias incluídos). Mesmo formato de panelPeriod.
export const NPS_PERIODS = [
  { key: "7d", label: "Últimos 7 dias" },
  { key: "30d", label: "Últimos 30 dias" },
  { key: "mes", label: "Este mês" },
  { key: "mes_anterior", label: "Mês anterior" },
  { key: "3m", label: "Últimos 3 meses" },
  { key: "6m", label: "Últimos 6 meses" },
  { key: "12m", label: "Últimos 12 meses" },
  { key: "ano_anterior", label: "Ano anterior" },
  { key: "custom", label: "Customizado" },
] as const;
export type NpsPeriodKey = (typeof NPS_PERIODS)[number]["key"];

const YMD = /^\d{4}-\d{2}-\d{2}$/;
// Meia-noite (no fuso de São Paulo) de um dia do calendário; o meio-dia UTC evita cair no dia vizinho.
const dateAt = (y: number, m: number, d: number) => dayStart(new Date(Date.UTC(y, m - 1, d, 12)));

export function npsPeriod(key: string | undefined, custom: { de?: string; ate?: string } = {}, now = new Date()) {
  const [y, m, d] = now.toLocaleDateString("en-CA", { timeZone: TZ }).split("-").map(Number);
  const tomorrow = dayStart(now, 1);
  const p = NPS_PERIODS.find((x) => x.key === key) ?? NPS_PERIODS[1];
  if (p.key === "custom" && custom.de && custom.ate && YMD.test(custom.de) && YMD.test(custom.ate)) {
    const [a, b] = [custom.de, custom.ate].sort();
    const [fy, fm, fd] = a.split("-").map(Number), [ty, tm, td] = b.split("-").map(Number);
    return { key: p.key, label: p.label, de: a, ate: b, from: dateAt(fy, fm, fd).toISOString(), to: dateAt(ty, tm, td + 1).toISOString() };
  }
  const range =
    p.key === "7d" ? { from: dayStart(now, -6), to: tomorrow }
    : p.key === "mes" ? { from: dateAt(y, m, 1), to: tomorrow }
    : p.key === "mes_anterior" ? { from: dateAt(y, m - 1, 1), to: dateAt(y, m, 1) }
    : p.key === "3m" ? { from: dateAt(y, m - 3, d + 1), to: tomorrow }
    : p.key === "6m" ? { from: dateAt(y, m - 6, d + 1), to: tomorrow }
    : p.key === "12m" ? { from: dateAt(y - 1, m, d + 1), to: tomorrow }
    : p.key === "ano_anterior" ? { from: dateAt(y - 1, 1, 1), to: dateAt(y, 1, 1) }
    : { from: dayStart(now, -29), to: tomorrow }; // 30d, e "custom" sem datas válidas
  const k = p.key === "custom" ? "30d" : p.key;
  return { key: k, label: NPS_PERIODS.find((x) => x.key === k)!.label, de: undefined, ate: undefined, from: range.from.toISOString(), to: range.to.toISOString() };
}
