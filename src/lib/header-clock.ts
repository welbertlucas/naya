// Relógio do cabeçalho: hora e data em pt-BR no fuso da empresa, e o agendamento que atualiza no começo de cada minuto.
// Funções puras (sem React e sem navegador), para valer no servidor, no cliente e nos testes.

export const FALLBACK_TIMEZONE = "America/Sao_Paulo";

export type ClockParts = {
  /** "14:35" */
  time: string;
  /** "terça-feira, 20 de outubro" */
  long: string;
  /** "ter., 20 de out." */
  short: string;
  /** "2026-10-20T14:35": para o atributo datetime do elemento time. */
  iso: string;
  timezone: string;
};

// Fuso da empresa (clients.timezone). Vazio ou inválido cai em Brasília, em silêncio: o relógio nunca mostra erro.
export function resolveTimezone(timezone: string | null | undefined): string {
  const tz = (timezone ?? "").trim();
  if (!tz) return FALLBACK_TIMEZONE;
  try {
    new Intl.DateTimeFormat("pt-BR", { timeZone: tz });
    return tz;
  } catch {
    return FALLBACK_TIMEZONE;
  }
}

type Formatters = { time: Intl.DateTimeFormat; long: Intl.DateTimeFormat; short: Intl.DateTimeFormat; iso: Intl.DateTimeFormat };
const cache = new Map<string, Formatters>();

function formattersFor(timeZone: string): Formatters {
  let f = cache.get(timeZone);
  if (!f) {
    f = {
      time: new Intl.DateTimeFormat("pt-BR", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
      long: new Intl.DateTimeFormat("pt-BR", { timeZone, weekday: "long", day: "numeric", month: "long" }),
      short: new Intl.DateTimeFormat("pt-BR", { timeZone, weekday: "short", day: "2-digit", month: "short" }),
      iso: new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    };
    cache.set(timeZone, f);
  }
  return f;
}

// `ms` é o instante em milissegundos (Date.now()); o fuso só decide como ele aparece.
export function formatClock(ms: number, timezone: string): ClockParts {
  const tz = resolveTimezone(timezone);
  const f = formattersFor(tz);
  const date = new Date(ms);
  const p: Record<string, string> = {};
  for (const part of f.iso.formatToParts(date)) p[part.type] = part.value;
  return {
    time: f.time.format(date),
    long: f.long.format(date),
    short: f.short.format(date),
    iso: `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`,
    timezone: tz,
  };
}

const MINUTE = 60_000;

// Quanto falta para o próximo minuto cheio (mais uma folga curta, para o relógio já ter virado quando o aviso disparar).
// Os fusos do Brasil têm deslocamento em horas inteiras, então o minuto cheio é o mesmo em qualquer um deles.
export function msUntilNextMinute(ms: number): number {
  return MINUTE - (ms % MINUTE) + 25;
}

// Chama onTick no começo de cada minuto, sem acumular erro (cada espera é recalculada pelo relógio). Devolve a função que para tudo.
export function startMinuteTicker(now: () => number, onTick: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const schedule = () => {
    timer = setTimeout(() => {
      if (stopped) return;
      onTick();
      schedule();
    }, msUntilNextMinute(now()));
  };
  schedule();
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
  };
}
